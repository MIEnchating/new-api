// One-time attendance repair for December 1–7, 2026. Run from the repository root:
//
//	go run ./scripts/backfill-checkin-dec2026 -env-file /path/to/.env
//	go run ./scripts/backfill-checkin-dec2026 -env-file /path/to/.env -apply
//
// SQL_DSN selects PostgreSQL/MySQL. SQLite requires an explicit SQLITE_PATH.
// Existing environment variables take precedence over values in the env file.
// No migrations, quota updates, or lottery grants are performed.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"github.com/QuantumNous/new-api/model"
	"github.com/glebarez/sqlite"
	"github.com/joho/godotenv"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	"gorm.io/gorm/logger"
)

type backfillSummary struct {
	Users    int
	Existing int64
	Missing  int64
	Inserted int64
}

func main() {
	apply := flag.Bool("apply", false, "Write missing check-ins; without this flag only preview the counts")
	envFile := flag.String("env-file", "", "Optional environment file containing SQL_DSN or SQLITE_PATH")
	flag.Parse()
	if flag.NArg() != 0 {
		fmt.Fprintln(os.Stderr, "Unexpected arguments; use -help for usage")
		os.Exit(1)
	}
	if *envFile != "" {
		if err := godotenv.Load(*envFile); err != nil {
			fmt.Fprintln(os.Stderr, "Cannot load the environment file")
			os.Exit(1)
		}
	}

	db, err := openBackfillDatabase(os.Getenv("SQL_DSN"), os.Getenv("SQLITE_PATH"))
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	sqlDB, err := db.DB()
	if err != nil {
		fmt.Fprintln(os.Stderr, "Cannot access the database connection")
		os.Exit(1)
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	summary, err := backfillDecemberCheckins(ctx, db, *apply)
	stop()
	closeErr := sqlDB.Close()
	if err != nil {
		fmt.Fprintln(os.Stderr, "Backfill failed; transaction rolled back:", err)
		os.Exit(1)
	}
	if closeErr != nil {
		fmt.Fprintln(os.Stderr, "Warning: database connection did not close cleanly")
	}
	mode := "PREVIEW"
	if *apply {
		mode = "APPLIED"
	}
	fmt.Printf("%s: 2026-12-01 through 2026-12-07; users=%d existing=%d missing=%d inserted=%d\n",
		mode, summary.Users, summary.Existing, summary.Missing, summary.Inserted)
	fmt.Println("Quota awarded: 0. Existing check-ins preserved. No lottery chances granted.")
}

// Open the existing primary database without application startup or migrations.
func openBackfillDatabase(dsn, sqlitePath string) (*gorm.DB, error) {
	var dialector gorm.Dialector
	switch {
	case strings.HasPrefix(dsn, "postgres://"), strings.HasPrefix(dsn, "postgresql://"):
		dialector = postgres.New(postgres.Config{DSN: dsn, PreferSimpleProtocol: true})
	case dsn == "" || strings.HasPrefix(dsn, "local"):
		if sqlitePath == "" {
			return nil, errors.New("set SQL_DSN for PostgreSQL/MySQL, or SQLITE_PATH for an existing SQLite file")
		}
		filePath, _, _ := strings.Cut(sqlitePath, "?")
		info, err := os.Stat(filepath.Clean(filePath))
		if err != nil || !info.Mode().IsRegular() {
			return nil, errors.New("SQLITE_PATH must point to an existing regular file")
		}
		dialector = sqlite.Open(sqlitePath)
	default:
		dialector = mysql.Open(dsn)
	}
	db, err := gorm.Open(dialector, &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	if err != nil {
		// Driver parsing errors may contain the DSN and its credentials.
		return nil, errors.New("cannot connect to the configured primary database; check SQL_DSN or SQLITE_PATH")
	}
	return db, nil
}

// Zero-reward records count toward the normal full-calendar-month check.
// Deleted users are excluded; disabled users remain part of the current users.
func backfillDecemberCheckins(ctx context.Context, db *gorm.DB, apply bool) (backfillSummary, error) {
	var summary backfillSummary
	err := db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var userIDs []int
		if err := tx.Model(&model.User{}).Order("id").Pluck("id", &userIDs).Error; err != nil {
			return err
		}
		summary.Users = len(userIDs)
		createdAt := time.Now().Unix()
		for _, userID := range userIDs {
			var existing int64
			if err := tx.Model(&model.Checkin{}).
				Where("user_id = ? AND checkin_date >= ? AND checkin_date <= ?", userID, "2026-12-01", "2026-12-07").
				Count(&existing).Error; err != nil {
				return err
			}
			if existing > 7 {
				return fmt.Errorf("user %d has duplicate check-in dates; refusing to continue", userID)
			}
			summary.Existing += existing
			summary.Missing += 7 - existing
			if !apply || existing == 7 {
				continue
			}
			records := make([]model.Checkin, 7)
			for i := range records {
				records[i] = model.Checkin{
					UserId: userID, CheckinDate: fmt.Sprintf("2026-12-%02d", i+1),
					QuotaAwarded: 0, CreatedAt: createdAt,
				}
			}
			result := tx.Clauses(clause.OnConflict{
				Columns:   []clause.Column{{Name: "user_id"}, {Name: "checkin_date"}},
				DoNothing: true,
			}).Create(&records)
			if result.Error != nil {
				return result.Error
			}
			summary.Inserted += result.RowsAffected
		}
		return nil
	})
	if err != nil {
		return backfillSummary{}, err
	}
	return summary, nil
}
