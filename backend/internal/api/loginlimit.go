package api

import (
	"sync"
	"time"
)

const (
	// loginMaxFailures wrong passwords within loginFailureWindow lock an
	// address until the oldest of them ages out.
	loginMaxFailures   = 5
	loginFailureWindow = 15 * time.Minute
	// loginTrackedMax bounds memory when many addresses are tried.
	loginTrackedMax = 10_000
)

// loginLimiter counts recent failed sign-ins per address.
//
// ponytail: in memory, so a restart or a second instance resets the counts;
// move it to Postgres if the API runs more than one instance.
type loginLimiter struct {
	mu    sync.Mutex
	fails map[string][]time.Time
	now   func() time.Time
}

func newLoginLimiter() *loginLimiter {
	return &loginLimiter{fails: make(map[string][]time.Time), now: time.Now}
}

// recent drops failures older than the window and returns the rest. Caller holds mu.
func (l *loginLimiter) recent(email string) []time.Time {
	cutoff := l.now().Add(-loginFailureWindow)
	times := l.fails[email]
	for len(times) > 0 && !times[0].After(cutoff) {
		times = times[1:]
	}
	if len(times) == 0 {
		delete(l.fails, email)
		return nil
	}
	l.fails[email] = times
	return times
}

// retryAfter is how long the address stays locked; zero when it may try now.
func (l *loginLimiter) retryAfter(email string) time.Duration {
	l.mu.Lock()
	defer l.mu.Unlock()
	times := l.recent(email)
	if len(times) < loginMaxFailures {
		return 0
	}
	return times[len(times)-loginMaxFailures].Add(loginFailureWindow).Sub(l.now())
}

func (l *loginLimiter) fail(email string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if _, tracked := l.fails[email]; !tracked && len(l.fails) >= loginTrackedMax {
		for e := range l.fails {
			l.recent(e) // sweep expired entries
		}
		if len(l.fails) >= loginTrackedMax {
			return // still full: stop tracking new addresses rather than grow
		}
	}
	l.fails[email] = append(l.recent(email), l.now())
}

func (l *loginLimiter) reset(email string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	delete(l.fails, email)
}
