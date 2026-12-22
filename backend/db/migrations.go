// Package db embeds the goose migrations so the server can apply them at startup.
package db

import "embed"

//go:embed migrations/*.sql
var Migrations embed.FS
