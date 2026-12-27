package handler

import (
	"context"
	"log"
	"sort"
	"sync"
	"time"

	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/types"
)

const (
	// Only chats with activity in this window get their online status
	// restored in bulk; older contacts resubscribe when they message again.
	presenceRecentWindow = 7 * 24 * time.Hour
	// Bulk subscriptions (reconnect restore and history sync) per connection.
	// A real WhatsApp client asks for the presence of the chats a person has
	// open, not of a whole address book.
	presenceBulkLimit = 200
)

// presenceBulkGap spaces bulk subscriptions so even the capped list is not a
// burst. A variable only so tests can shorten it.
var presenceBulkGap = 25 * time.Millisecond

// presenceTracker remembers which one-to-one chats were active recently and
// which presences were already requested on the current connection.
//
// The worker has no access to the inbox database, so recency comes from what
// this process has seen: live messages and history-sync conversation
// timestamps. After a process restart the list starts empty and fills as
// customers message again.
type presenceTracker struct {
	mu         sync.Mutex
	now        func() time.Time
	lastActive map[string]time.Time
	subscribed map[string]struct{}
	bulkCount  int
}

func newPresenceTracker() *presenceTracker {
	return &presenceTracker{
		now:        time.Now,
		lastActive: make(map[string]time.Time),
		subscribed: make(map[string]struct{}),
	}
}

// noteActivity records chat activity at the given time, keeping the latest.
func (t *presenceTracker) noteActivity(jid string, at time.Time) {
	if jid == "" || at.IsZero() {
		return
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	if previous, ok := t.lastActive[jid]; !ok || at.After(previous) {
		t.lastActive[jid] = at
	}
	// Keep memory bounded on a long-running busy line.
	if len(t.lastActive) > presenceBulkLimit*20 {
		t.pruneLocked()
	}
}

// isRecent reports whether the time falls inside the recent-activity window.
func (t *presenceTracker) isRecent(at time.Time) bool {
	return !at.IsZero() && t.now().Sub(at) <= presenceRecentWindow
}

func (t *presenceTracker) pruneLocked() {
	for jid, at := range t.lastActive {
		if !t.isRecent(at) {
			delete(t.lastActive, jid)
		}
	}
}

// resetConnection forgets what was subscribed: subscriptions are scoped to a
// WhatsApp connection, so each new connection starts over.
func (t *presenceTracker) resetConnection() {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.subscribed = make(map[string]struct{})
	t.bulkCount = 0
}

// recent returns the most recently active chats inside the window, newest
// first, at most presenceBulkLimit of them.
func (t *presenceTracker) recent() []string {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.pruneLocked()
	jids := make([]string, 0, len(t.lastActive))
	for jid := range t.lastActive {
		jids = append(jids, jid)
	}
	sort.Slice(jids, func(i, j int) bool {
		a, b := t.lastActive[jids[i]], t.lastActive[jids[j]]
		if a.Equal(b) {
			return jids[i] < jids[j]
		}
		return a.After(b)
	})
	if len(jids) > presenceBulkLimit {
		jids = jids[:presenceBulkLimit]
	}
	return jids
}

// claim reserves a subscription for this connection. It returns false when
// the chat was already subscribed, or when a bulk claim would exceed the
// per-connection bulk limit. Live-message claims are not capped: they mirror a
// person opening a chat that just messaged them.
func (t *presenceTracker) claim(jid string, bulk bool) bool {
	t.mu.Lock()
	defer t.mu.Unlock()
	if _, done := t.subscribed[jid]; done {
		return false
	}
	if bulk {
		if t.bulkCount >= presenceBulkLimit {
			return false
		}
		t.bulkCount++
	}
	t.subscribed[jid] = struct{}{}
	return true
}

// release undoes a claim whose subscription request failed, so a later event
// can retry it.
func (t *presenceTracker) release(jid string, bulk bool) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if _, ok := t.subscribed[jid]; !ok {
		return
	}
	delete(t.subscribed, jid)
	if bulk && t.bulkCount > 0 {
		t.bulkCount--
	}
}

// isPresenceTarget reports whether a JID is a one-to-one phone-number chat
// other than our own account.
func isPresenceTarget(jid, own types.JID) bool {
	return jid.Server == types.DefaultUserServer && jid.User != "" &&
		jid.ToNonAD() != own.ToNonAD()
}

// subscribePresenceOnce asks WhatsApp for one chat's presence unless it was
// already requested on this connection (or the bulk limit is reached).
func (h *Handler) subscribePresenceOnce(ctx context.Context, jid types.JID, bulk bool) bool {
	if h.config.Client == nil {
		return false
	}
	key := jid.ToNonAD().String()
	if !h.presence().claim(key, bulk) {
		return false
	}
	if err := h.config.Client.SubscribePresence(ctx, jid.ToNonAD()); err != nil {
		h.presence().release(key, bulk)
		log.Printf("Failed to subscribe to presence for %s: %v", key, err)
		return false
	}
	return true
}

// subscribeToRecentChats restores presence subscriptions after a connection,
// for recently active chats only and within the bulk limit.
func (h *Handler) subscribeToRecentChats() {
	if h.config.Client == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()

	subscribed := 0
	for _, key := range h.presence().recent() {
		jid, err := types.ParseJID(key)
		if err != nil {
			continue
		}
		if !h.subscribePresenceOnce(ctx, jid, true) {
			continue
		}
		subscribed++
		select {
		case <-ctx.Done():
			log.Printf("Presence restore stopped after %d recent chats: %v", subscribed, ctx.Err())
			return
		case <-time.After(presenceBulkGap):
		}
	}
	log.Printf("Restored presence subscriptions for %d recent chats", subscribed)
}

// ownJID is this account's phone-number JID, or empty before pairing.
func (h *Handler) ownJID() types.JID {
	if h.config.Client == nil {
		return types.EmptyJID
	}
	client := h.config.Client.GetClient()
	if client == nil || client.Store == nil || client.Store.ID == nil {
		return types.EmptyJID
	}
	return client.Store.ID.ToNonAD()
}

// historyConversationActivity is when a history-sync conversation was last
// active, or the zero time when WhatsApp did not say.
func historyConversationActivity(conv *waHistorySync.Conversation) time.Time {
	seconds := conv.GetLastMsgTimestamp()
	if conversation := conv.GetConversationTimestamp(); conversation > seconds {
		seconds = conversation
	}
	if seconds == 0 {
		return time.Time{}
	}
	return time.Unix(int64(seconds), 0)
}
