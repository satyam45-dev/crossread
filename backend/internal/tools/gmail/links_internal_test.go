package gmail

import "testing"

func TestMailboxURLOpensTheSendingAccount(t *testing.T) {
	if got, want := mailboxURL("a+b@x.test", "all/123"), "https://mail.google.com/mail/?authuser=a%2Bb%40x.test#all/123"; got != want {
		t.Errorf("mailboxURL = %q, want %q", got, want)
	}
}
