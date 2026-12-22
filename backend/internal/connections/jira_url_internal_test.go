package connections

import (
	"errors"
	"net"
	"net/http"
	"net/http/httptest"
	"testing"
)

// Deployed, a Jira URL that names this machine or a private network is refused
// before the server ever fetches it. Not parallel: it flips a package setting.
func TestDeployedServerRefusesInternalJiraHosts(t *testing.T) {
	RefuseInternalJiraHosts = true
	t.Cleanup(func() { RefuseInternalJiraHosts = false })

	refused := []string{
		"http://localhost:8080",
		"https://localhost.",
		"http://127.0.0.1:5432",
		"https://[::1]",
		"https://[::ffff:127.0.0.1]",
		"https://10.0.0.5",
		"https://192.168.1.1",
		"https://169.254.169.254",
		"https://0.0.0.0",
		"https://api.localhost",
	}
	for _, raw := range refused {
		if _, err := ValidateJiraBaseURL(raw); err == nil {
			t.Errorf("ValidateJiraBaseURL(%q) = nil error, want refused", raw)
		}
	}
	if got, err := ValidateJiraBaseURL("https://acme.atlassian.net/"); err != nil || got != "https://acme.atlassian.net" {
		t.Errorf("public site: got %q, %v; want https://acme.atlassian.net, nil", got, err)
	}
}

// Locally the exemption stays, so dev servers and httptest fakes still work.
func TestLocalServerKeepsLoopbackJiraHosts(t *testing.T) {
	if _, err := ValidateJiraBaseURL("http://127.0.0.1:9999"); err != nil {
		t.Errorf("loopback refused locally: %v", err)
	}
}

// Deployed, the user-site client refuses at dial time an address the URL
// check can't see: here a name ("localhost") the system resolves inside.
func TestUserSiteClientRefusesInternalAddressesAtDial(t *testing.T) {
	internal := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte("internal secret"))
	}))
	defer internal.Close()
	_, port, _ := net.SplitHostPort(internal.Listener.Addr().String())

	if UserSiteHTTPClient() != nil {
		t.Fatal("locally the client should be httpx's default (nil)")
	}
	RefuseInternalJiraHosts = true
	t.Cleanup(func() { RefuseInternalJiraHosts = false })
	client := UserSiteHTTPClient()

	for _, target := range []string{"http://localhost:" + port, "http://127.0.0.1:" + port} {
		resp, err := client.Get(target)
		if err == nil {
			resp.Body.Close()
			t.Errorf("GET %s succeeded, want refused at dial", target)
		} else if !errors.Is(err, errInternalAddress) {
			t.Errorf("GET %s error = %v, want errInternalAddress", target, err)
		}
	}

	for addr, want := range map[string]error{
		"8.8.8.8:443":              nil,
		"[2606:4700::1111]:443":    nil,
		"10.1.2.3:443":             errInternalAddress,
		"169.254.169.254:80":       errInternalAddress,
		"[::ffff:192.168.0.1]:443": errInternalAddress,
		"[fd00::1]:443":            errInternalAddress,
		"0.0.0.0:443":              errInternalAddress,
		"not-an-ip:443":            errInternalAddress,
	} {
		if got := refuseInternalDial("tcp", addr, nil); !errors.Is(got, want) {
			t.Errorf("refuseInternalDial(%s) = %v, want %v", addr, got, want)
		}
	}
}
