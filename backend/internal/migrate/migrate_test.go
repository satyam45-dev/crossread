package migrate

import (
	"context"
	"io"
	"log/slog"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
)

// A fresh database is brought fully up to date (goose and River), and a second
// run is a no-op. Uses a throwaway database next to TEST_DATABASE_URL.
func TestUpMigratesAFreshDatabaseAndIsIdempotent(t *testing.T) {
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("TEST_DATABASE_URL not set; skipping database-backed test")
	}
	ctx := context.Background()
	admin, err := pgx.Connect(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer admin.Close(ctx)

	name := "migrate_test_" + strings.ReplaceAll(time.Now().Format("150405.000000"), ".", "")
	if _, err := admin.Exec(ctx, "CREATE DATABASE "+name); err != nil {
		t.Skipf("cannot create a scratch database: %v", err)
	}
	t.Cleanup(func() { _, _ = admin.Exec(context.Background(), "DROP DATABASE IF EXISTS "+name+" WITH (FORCE)") })

	u, err := url.Parse(dsn)
	if err != nil {
		t.Fatal(err)
	}
	u.Path = "/" + name
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))

	for run := 1; run <= 2; run++ {
		if err := Up(ctx, u.String(), logger); err != nil {
			t.Fatalf("run %d: %v", run, err)
		}
	}

	conn, err := pgx.Connect(ctx, u.String())
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close(ctx)
	entries, err := Migrations()
	if err != nil {
		t.Fatal(err)
	}
	var applied int
	var hasConversations, hasRiver bool
	if err := conn.QueryRow(ctx, `SELECT
		(SELECT count(*) FROM goose_db_version WHERE version_id > 0 AND is_applied),
		to_regclass('conversations') IS NOT NULL,
		to_regclass('river_job') IS NOT NULL`).Scan(&applied, &hasConversations, &hasRiver); err != nil {
		t.Fatal(err)
	}
	if applied != len(entries) || !hasConversations || !hasRiver {
		t.Errorf("applied %d of %d migrations (each once), conversations %v, river_job %v; want all, true, true",
			applied, len(entries), hasConversations, hasRiver)
	}
}
