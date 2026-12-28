import { createClient } from '@supabase/supabase-js';
import apiService, { invalidateSharedGets } from './api';
import { createLiveTopics } from '../utils/liveTopics';

const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL,
  import.meta.env.VITE_SUPABASE_ANON_KEY,
  { realtime: { params: { eventsPerSecond: 10 } } }
);

// The server gives each channel's private topic to members entitled to it.
const { listen } = createLiveTopics({
  getTopics: (names) => apiService.getRealtimeTopics(names),
  openChannel: (topic, event, onSignal) => {
    const channel = supabase.channel(topic);
    channel.on('broadcast', { event }, (msg) => onSignal(msg.payload)).subscribe();
    return () => supabase.removeChannel(channel);
  },
  // The server changed something: a refetch must not join a GET from before it.
  beforeEvent: invalidateSharedGets,
});

// Channel name for a one-on-one chat thread.
// Profile IDs are sorted so both participants subscribe to the same channel.
export const chatChannelName = (profileIdA, profileIdB) => {
  const [a, b] = [profileIdA, profileIdB].sort();
  return `chat:${a}:${b}`;
};

// Channel name for a profile's inbox (conversation list, requests).
export const inboxChannelName = (profileId) => `inbox:${profileId}`;

// Subscribe to new-message events on a chat thread.
// Returns a cleanup function.
export const subscribeToChat = (profileIdA, profileIdB, onNewMessage) =>
  listen(chatChannelName(profileIdA, profileIdB), 'new_message', onNewMessage);

// Subscribe to inbox-level events for a profile (new conversation, accepted request, etc.).
export const subscribeToInbox = (profileId, onUpdate) =>
  listen(inboxChannelName(profileId), 'inbox_update', onUpdate);

// Channel name for a profile's bookings stream (deal mutations).
// Names match the backend's utils/liveTopics.
export const dealsChannelName = (profileId) => `deals:${profileId}`;

// Subscribe to deal-mutation events for a profile. Backend broadcasts here
// from every deal-mutating endpoint, so BookingsScreen can re-fetch
// instead of relying on manual refresh.
export const subscribeToDeals = (profileId, onDealUpdate) =>
  listen(dealsChannelName(profileId), 'deal_update', onDealUpdate);

// Tours are browsed, not addressed, so there is no per-profile channel:
// one `tours` channel carries state changes that other people's open screens
// need to reflect (right now, whether a tour still takes offers). Must match
// the backend's TOURS.
export const TOURS_CHANNEL = 'tours';

export const subscribeToTours = (onTourUpdate) => listen(TOURS_CHANNEL, 'tour_update', onTourUpdate);

export default supabase;
