package handler

import (
	"context"
	"errors"
	"fmt"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
)

func fixedTracker(now time.Time) *presenceTracker {
	tracker := newPresenceTracker()
	tracker.now = func() time.Time { return now }
	return tracker
}

func userJID(n int) string {
	return fmt.Sprintf("88017%08d@s.whatsapp.net", n)
}

func TestPresenceTrackerRecentKeepsNewestWithinWindowAndLimit(t *testing.T) {
	now := time.Date(2026, 12, 21, 12, 0, 0, 0, time.UTC)
	tracker := fixedTracker(now)

	for i := 0; i < presenceBulkLimit+50; i++ {
		tracker.noteActivity(userJID(i), now.Add(-time.Duration(i)*time.Minute))
	}
	tracker.noteActivity("old@s.whatsapp.net", now.Add(-8*24*time.Hour))
	// An older event never moves a chat's activity backwards.
	tracker.noteActivity(userJID(0), now.Add(-6*24*time.Hour))

	recent := tracker.recent()
	if len(recent) != presenceBulkLimit {
		t.Fatalf("recent() returned %d chats, want %d", len(recent), presenceBulkLimit)
	}
	if recent[0] != userJID(0) || recent[len(recent)-1] != userJID(presenceBulkLimit-1) {
		t.Fatalf("recent() is not newest first: first=%s last=%s", recent[0], recent[len(recent)-1])
	}
	for _, jid := range recent {
		if jid == "old@s.whatsapp.net" {
			t.Fatal("a chat older than the window was included")
		}
	}
}

func TestPresenceTrackerIgnoresEmptyActivity(t *testing.T) {
	tracker := fixedTracker(time.Now())
	tracker.noteActivity("", time.Now())
	tracker.noteActivity(userJID(1), time.Time{})
	if got := tracker.recent(); len(got) != 0 {
		t.Fatalf("recent() = %v, want none", got)
	}
}

func TestPresenceTrackerClaimCapsBulkButNotLiveAndDedupes(t *testing.T) {
	tracker := newPresenceTracker()
	for i := 0; i < presenceBulkLimit; i++ {
		if !tracker.claim(userJID(i), true) {
			t.Fatalf("bulk claim %d refused below the limit", i)
		}
	}
	if tracker.claim(userJID(presenceBulkLimit), true) {
		t.Fatal("bulk claim allowed past the limit")
	}
	if !tracker.claim(userJID(presenceBulkLimit), false) {
		t.Fatal("live claim was capped by the bulk limit")
	}
	if tracker.claim(userJID(0), false) || tracker.claim(userJID(presenceBulkLimit), false) {
		t.Fatal("a chat was claimed twice on one connection")
	}

	tracker.release(userJID(0), true)
	if !tracker.claim(userJID(0), true) {
		t.Fatal("a released bulk claim could not be retried")
	}

	tracker.resetConnection()
	if !tracker.claim(userJID(0), true) {
		t.Fatal("a new connection did not start over")
	}
}

func TestSubscribeToRecentChatsOnlyAsksForRecentChatsOnce(t *testing.T) {
	previousGap := presenceBulkGap
	presenceBulkGap = 0
	defer func() { presenceBulkGap = previousGap }()

	mock := &mockDownloader{}
	h := New(Config{Client: mock})
	now := time.Now()
	for i := 0; i < presenceBulkLimit+20; i++ {
		h.presence().noteActivity(userJID(i), now.Add(-time.Duration(i)*time.Second))
	}
	h.presence().noteActivity(userJID(9999), now.Add(-30*24*time.Hour))

	h.subscribeToRecentChats()
	if got := len(mock.subscribedPresences()); got != presenceBulkLimit {
		t.Fatalf("subscribed to %d chats, want %d", got, presenceBulkLimit)
	}

	// A second restore on the same connection sends nothing new.
	h.subscribeToRecentChats()
	if got := len(mock.subscribedPresences()); got != presenceBulkLimit {
		t.Fatalf("restore repeated subscriptions: %d", got)
	}

	// A reconnect starts a fresh round.
	h.presence().resetConnection()
	h.subscribeToRecentChats()
	if got := len(mock.subscribedPresences()); got != 2*presenceBulkLimit {
		t.Fatalf("reconnect subscribed %d in total, want %d", got, 2*presenceBulkLimit)
	}
}

func TestSubscribePresenceOnceRetriesAfterFailure(t *testing.T) {
	mock := &mockDownloader{subscribePresenceErr: errors.New("offline")}
	h := New(Config{Client: mock})
	jid := types.NewJID("8801700000001", types.DefaultUserServer)

	if h.subscribePresenceOnce(context.Background(), jid, false) {
		t.Fatal("a failed subscription was reported as done")
	}
	mock.mu.Lock()
	mock.subscribePresenceErr = nil
	mock.mu.Unlock()
	if !h.subscribePresenceOnce(context.Background(), jid, false) {
		t.Fatal("the subscription was not retried after a failure")
	}
	if h.subscribePresenceOnce(context.Background(), jid, false) {
		t.Fatal("the same chat was subscribed twice")
	}
}

func TestIsPresenceTarget(t *testing.T) {
	own := types.NewJID("8801700000000", types.DefaultUserServer)
	cases := []struct {
		jid  types.JID
		want bool
	}{
		{types.NewJID("8801700000001", types.DefaultUserServer), true},
		{own, false},
		{types.NewJID("120363000000000000", types.GroupServer), false},
		{types.NewJID("123", types.HiddenUserServer), false},
		{types.NewJID("", types.DefaultUserServer), false},
	}
	for _, tc := range cases {
		if got := isPresenceTarget(tc.jid, own); got != tc.want {
			t.Errorf("isPresenceTarget(%s) = %v, want %v", tc.jid, got, tc.want)
		}
	}
}

func TestHistoryConversationActivityUsesLatestTimestamp(t *testing.T) {
	conv := &waHistorySync.Conversation{
		LastMsgTimestamp:      proto.Uint64(1_700_000_000),
		ConversationTimestamp: proto.Uint64(1_700_000_500),
	}
	if got := historyConversationActivity(conv).Unix(); got != 1_700_000_500 {
		t.Fatalf("activity = %d, want the later timestamp", got)
	}
	if !historyConversationActivity(&waHistorySync.Conversation{}).IsZero() {
		t.Fatal("a conversation without timestamps should have no activity time")
	}
}
