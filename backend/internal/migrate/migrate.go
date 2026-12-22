// Package migrate brings the database schema up to date at server startup:
// the application schema (goose, embedded from db/migrations) and then River's.
//
// It runs before the new server starts listening, so a deploy never serves code
// against an older schema. A failing migration stops the new server, and Render
// keeps the previous deploy serving. While the new instance migrates, the old one
// is still live, so migrations must stay backward compatible (add, don't rename
// or drop in the same deploy).
package migrate

import (
	"context"
	"database/sql"
	"fmt"
	"io/fs"
	"log/slog"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"
	"github.com/riverqueue/river/riverdriver/riverpgxv5"
	"github.com/riverqueue/river/rivermigrate"

	"cortex/db"
)

// timeout bounds the whole run so a stuck lock fails the deploy instead of hanging it.
const timeout = 2 * time.Minute

// Up applies every pending goose migration, then River's.
//
// ponytail: no cross-instance lock (Neon's pooled URL can't hold a session
// advisory lock); fine while the API runs one instance at a time.
func Up(ctx context.Context, databaseURL string, logger *slog.Logger) error {
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	pool, err := pgxpool.New(ctx, databaseURL)
	if err != nil {
		return fmt.Errorf("migrate: connect: %w", err)
	}
	defer pool.Close()

	sqlDB := stdlib.OpenDBFromPool(pool)
	defer sqlDB.Close()
	if err := gooseUp(ctx, sqlDB, logger); err != nil {
		return err
	}

	migrator, err := rivermigrate.New(riverpgxv5.New(pool), nil)
	if err != nil {
		return fmt.Errorf("migrate: river migrator: %w", err)
	}
	res, err := migrator.Migrate(ctx, rivermigrate.DirectionUp, nil)
	if err != nil {
		return fmt.Errorf("migrate: river schema: %w", err)
	}
	for _, v := range res.Versions {
		logger.Info("applied river migration", "version", v.Version, "name", v.Name)
	}
	return nil
}

// Migrations lists the embedded goose migration files.
func Migrations() ([]fs.DirEntry, error) {
	return fs.ReadDir(db.Migrations, "migrations")
}

func gooseUp(ctx context.Context, sqlDB *sql.DB, logger *slog.Logger) error {
	migrations, err := fs.Sub(db.Migrations, "migrations")
	if err != nil {
		return fmt.Errorf("migrate: embedded migrations: %w", err)
	}
	provider, err := goose.NewProvider(goose.DialectPostgres, sqlDB, migrations)
	if err != nil {
		return fmt.Errorf("migrate: goose provider: %w", err)
	}
	results, err := provider.Up(ctx)
	for _, r := range results {
		logger.Info("applied migration", "version", r.Source.Version, "file", r.Source.Path, "took", r.Duration.Round(time.Millisecond))
	}
	if err != nil {
		return fmt.Errorf("migrate: apply: %w", err)
	}
	version, err := provider.GetDBVersion(ctx)
	if err != nil {
		return fmt.Errorf("migrate: read version: %w", err)
	}
	logger.Info("database schema up to date", "version", version)
	return nil
}
