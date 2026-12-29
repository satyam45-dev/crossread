package jobs

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/riverqueue/river"
	"github.com/riverqueue/river/riverdriver/riverpgxv5"
	"github.com/riverqueue/river/rivertype"
)

// Queue is the enqueue side of the job system. It hides *river.Client so the
// HTTP layer doesn't import River and tests can fake enqueue failures.
type Queue struct {
	client *river.Client[pgx.Tx]
	logger *slog.Logger
	// processing records whether workers were configured, so Start and Stop
	// don't depend on River's insert-only representation.
	processing bool
}

// jobTimeout bounds one agent run. River's default (1 minute)
// kills deep investigations; MAX_ITERATIONS is the real bound, so this only
// stops wedged jobs. Must stay below RescueStuckJobsAfter (1h default).
const jobTimeout = 15 * time.Minute

// Config configures the job queue.
type Config struct {
	// Pool is the database River uses for its own tables.
	Pool *pgxpool.Pool
	// Worker executes agent runs. Nil registers no workers (enqueue-only client).
	Worker *AgentRunWorker
	// WriteWorker performs approved writes. Nil means this process cannot execute
	// writes.
	WriteWorker *ExecuteWriteWorker
	// ResumeWorker continues runs paused for approval, on the agent-run queue.
	ResumeWorker *ResumeRunWorker
	// ExpireWorker sweeps undecided proposals and registers the hourly periodic
	// job. Without it, stale proposals are only refused on approval.
	ExpireWorker *ExpireActionsWorker
	// MaxWorkers is the concurrency on the agent_runs queue.
	MaxWorkers int
	// WriteWorkers is the concurrency on the write_actions queue.
	WriteWorkers int
	// Logger receives River's own logs.
	Logger *slog.Logger
}

// New builds the queue. With no workers it is insert-only: River needs Queues
// and Workers both present or both absent.
func New(cfg Config) (*Queue, error) {
	if cfg.Pool == nil {
		return nil, errors.New("jobs: Pool is required")
	}
	logger := cfg.Logger
	if logger == nil {
		logger = slog.Default()
	}

	riverConfig := &river.Config{Logger: logger, JobTimeout: jobTimeout}

	processing := cfg.Worker != nil ||
		cfg.WriteWorker != nil || cfg.ResumeWorker != nil || cfg.ExpireWorker != nil
	if processing {
		workers := river.NewWorkers()
		queues := map[string]river.QueueConfig{}

		if cfg.Worker != nil {
			if err := river.AddWorkerSafely(workers, cfg.Worker); err != nil {
				return nil, fmt.Errorf("jobs: register agent run worker: %w", err)
			}
			queues[AgentRunQueue] = river.QueueConfig{MaxWorkers: positive(cfg.MaxWorkers, 1)}
		}
		if cfg.ResumeWorker != nil {
			if err := river.AddWorkerSafely(workers, cfg.ResumeWorker); err != nil {
				return nil, fmt.Errorf("jobs: register run resume worker: %w", err)
			}
			// Resumes share the agent-run concurrency budget.
			queues[AgentRunQueue] = river.QueueConfig{MaxWorkers: positive(cfg.MaxWorkers, 1)}
		}
		if cfg.WriteWorker != nil {
			if err := river.AddWorkerSafely(workers, cfg.WriteWorker); err != nil {
				return nil, fmt.Errorf("jobs: register write execution worker: %w", err)
			}
			queues[WriteActionQueue] = river.QueueConfig{MaxWorkers: positive(cfg.WriteWorkers, 1)}
		}
		if cfg.ExpireWorker != nil {
			if err := river.AddWorkerSafely(workers, cfg.ExpireWorker); err != nil {
				return nil, fmt.Errorf("jobs: register action expiry worker: %w", err)
			}
			queues[WriteActionQueue] = river.QueueConfig{MaxWorkers: positive(cfg.WriteWorkers, 1)}
			// Scheduled by River, so it survives restarts and doesn't double up across
			// instances. RunOnStart catches up after downtime.
			riverConfig.PeriodicJobs = append(riverConfig.PeriodicJobs, river.NewPeriodicJob(
				river.PeriodicInterval(expireInterval),
				func() (river.JobArgs, *river.InsertOpts) {
					return ExpireActionsArgs{}, &river.InsertOpts{Queue: WriteActionQueue}
				},
				&river.PeriodicJobOpts{RunOnStart: true},
			))
		}

		riverConfig.Workers = workers
		riverConfig.Queues = queues
	}

	client, err := river.NewClient(riverpgxv5.New(cfg.Pool), riverConfig)
	if err != nil {
		return nil, fmt.Errorf("jobs: build river client: %w", err)
	}
	queue := &Queue{client: client, logger: logger, processing: processing}

	// The write and expire workers enqueue resumes onto this queue. Close that
	// construction cycle here, before Start, so nothing races the field write.
	if cfg.WriteWorker != nil {
		cfg.WriteWorker.queue = queue
	}
	if cfg.ExpireWorker != nil {
		cfg.ExpireWorker.queue = queue
	}
	return queue, nil
}

// EnqueueAgentRun inserts an agent run job inside the caller's transaction, so
// the job is visible only if the run row commits, and a failed enqueue rolls
// the run back.
func (q *Queue) EnqueueAgentRun(ctx context.Context, tx pgx.Tx, runID uuid.UUID) error {
	if _, err := q.client.InsertTx(ctx, tx, AgentRunArgs{RunID: runID}, &river.InsertOpts{
		Queue: AgentRunQueue,
		// Two attempts, not River's 25: the retry only covers a worker killed mid-run.
		// Ordinary failures are recorded as status=failed and return nil.
		MaxAttempts: 2,
	}); err != nil {
		return fmt.Errorf("enqueue agent run %s: %w", runID, err)
	}
	return nil
}

func positive(value, fallback int) int {
	if value > 0 {
		return value
	}
	return fallback
}

// Start begins processing jobs. It is a no-op on an insert-only queue.
func (q *Queue) Start(ctx context.Context) error {
	if !q.processing {
		return nil
	}
	if err := q.client.Start(ctx); err != nil {
		return fmt.Errorf("jobs: start river client: %w", err)
	}
	return nil
}

// Stop drains in-flight jobs until they finish or ctx expires. Draining keeps
// already-paid LLM work instead of retrying from scratch.
func (q *Queue) Stop(ctx context.Context) error {
	if !q.processing {
		return nil
	}
	if err := q.client.Stop(ctx); err != nil {
		return fmt.Errorf("jobs: stop river client: %w", err)
	}
	return nil
}

// EnqueueExecuteWrite inserts a write execution job inside the caller's
// transaction: no send for a rolled-back approval, no approval without a job.
func (q *Queue) EnqueueExecuteWrite(ctx context.Context, tx pgx.Tx, actionID uuid.UUID) error {
	if _, err := q.client.InsertTx(ctx, tx, ExecuteWriteArgs{ActionID: actionID}, &river.InsertOpts{
		Queue: WriteActionQueue,
		// Write failures are usually transient and retries are cheap; the CAS on the
		// action row ensures only one attempt reaches upstream.
		MaxAttempts: 3,
		// One job per action, ever (e.g. double-clicked approve).
		UniqueOpts: river.UniqueOpts{ByArgs: true},
	}); err != nil {
		return fmt.Errorf("enqueue write execution %s: %w", actionID, err)
	}
	return nil
}

// EnqueueResumeRun queues the continuation of a paused run inside the caller's
// transaction. Callers decide to resume from their own uncommitted settlement;
// enqueueing outside it lets the job see pre-commit state and drop the resume.
func (q *Queue) EnqueueResumeRun(ctx context.Context, tx pgx.Tx, runID uuid.UUID) error {
	if _, err := q.client.InsertTx(ctx, tx, ResumeRunArgs{RunID: runID}, &river.InsertOpts{
		Queue:       AgentRunQueue,
		MaxAttempts: 2,
		// One in-flight resume per run, so concurrent settlements can't start two
		// loops. All four required states must be listed or River rejects the insert;
		// retryable is added on top.
		UniqueOpts: river.UniqueOpts{
			ByArgs: true,
			ByState: []rivertype.JobState{
				rivertype.JobStateAvailable,
				rivertype.JobStatePending,
				rivertype.JobStateRunning,
				rivertype.JobStateScheduled,
				rivertype.JobStateRetryable,
			},
		},
	}); err != nil {
		return fmt.Errorf("enqueue resume of run %s: %w", runID, err)
	}
	return nil
}
