package api

import (
	"testing"
	"time"
)

// Five failures lock the address until the oldest ages out; other addresses
// and a successful sign-in are unaffected.
func TestLoginLimiter(t *testing.T) {
	clock := time.Date(2026, 12, 22, 10, 0, 0, 0, time.UTC)
	l := newLoginLimiter()
	l.now = func() time.Time { return clock }

	for i := range loginMaxFailures {
		if got := l.retryAfter("a@x.test"); got != 0 {
			t.Fatalf("locked after %d failures, want only after %d", i, loginMaxFailures)
		}
		l.fail("a@x.test")
		clock = clock.Add(time.Minute)
	}
	// Failures at 10:00..10:04; now 10:05. Unlocks when 10:00 ages out at 10:15.
	if got := l.retryAfter("a@x.test"); got != 10*time.Minute {
		t.Errorf("retryAfter = %v, want 10m", got)
	}
	if got := l.retryAfter("b@x.test"); got != 0 {
		t.Errorf("other address locked: %v", got)
	}
	clock = clock.Add(10 * time.Minute)
	if got := l.retryAfter("a@x.test"); got != 0 {
		t.Errorf("still locked once the oldest failure aged out: %v", got)
	}
	l.fail("a@x.test") // back to five in the window
	if l.retryAfter("a@x.test") == 0 {
		t.Error("not locked again at five failures in the window")
	}
	l.reset("a@x.test")
	if got := l.retryAfter("a@x.test"); got != 0 {
		t.Errorf("locked after reset: %v", got)
	}
}

// A full table sweeps expired entries, and stops tracking rather than grow.
func TestLoginLimiterBounded(t *testing.T) {
	clock := time.Date(2026, 12, 22, 10, 0, 0, 0, time.UTC)
	l := newLoginLimiter()
	l.now = func() time.Time { return clock }
	for i := range loginTrackedMax {
		l.fails[string(rune(i))+"@x.test"] = []time.Time{clock}
	}
	l.fail("new@x.test")
	if len(l.fails) != loginTrackedMax {
		t.Fatalf("tracked %d, want the cap %d", len(l.fails), loginTrackedMax)
	}
	clock = clock.Add(loginFailureWindow + time.Second)
	l.fail("new@x.test")
	if len(l.fails) != 1 {
		t.Errorf("tracked %d after the sweep, want only the new address", len(l.fails))
	}
}
