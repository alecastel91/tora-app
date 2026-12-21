import React from 'react';
import { useLanguage } from '../../contexts/LanguageContext';
import { renderNotificationText } from '../../utils/notificationText';
import { useAppContext } from '../../contexts/AppContext';
import { goManageTab, goTourSubTab } from '../../utils/navigation';
import { notificationRoute } from '../../utils/notificationRoutes';

const NotificationDropdown = ({ onClose, freshIds = [], onMarkAllRead, onSwitchTab }) => {
  const { t, language } = useLanguage();
  const { notifications, reloadProfileData } = useAppContext();
  const fresh = new Set(freshIds);

  const getTimeAgo = (timestamp) => {
    const now = new Date();
    const notifTime = new Date(timestamp);
    const diffMs = now - notifTime;
    const diffMins = Math.floor(diffMs / 60000);
    const diffHours = Math.floor(diffMs / 3600000);
    const diffDays = Math.floor(diffMs / 86400000);

    if (diffMins < 1) return t('notifications.justNow') || 'Just now';
    if (diffMins < 60) return `${diffMins} ${t('notifications.minAgo')}`;
    if (diffHours < 24) return `${diffHours} ${t('notifications.hourAgo')}`;
    return t('notifications.daysAgo', { n: diffDays });
  };

  // Where each type leads lives in utils/notificationRoutes (shared with the phone).
  const handleNotificationClick = (notif) => {
    // An artist took over or declined a profile this agent built: the roster changed.
    if (notif.type?.startsWith('ARTIST_DRAFT_')) reloadProfileData?.();
    const route = notificationRoute(notif);
    if (route?.manageTab) {
      goManageTab(route.manageTab);
    } else if (route?.tourSubTab) {
      goTourSubTab(route.tourSubTab, { tourId: route.tourId });
    } else if (route?.settings) {
      window.dispatchEvent(new CustomEvent('tora:open-settings', { detail: { section: route.settings } }));
    } else if (route?.tab && onSwitchTab) {
      onSwitchTab(route.tab);
      // Booking notifications carry the deal: land on that card, expanded.
      if (route.dealId) window.dispatchEvent(new CustomEvent('tora:open-deal', { detail: { dealId: route.dealId } }));
      if (route.subtab) window.dispatchEvent(new CustomEvent('tora:messages-subtab', { detail: { subtab: route.subtab } }));
    }
    if (onClose) onClose();
  };

  return (
    <div className="notifications-dropdown">
      <div className="notifications-header">
        <span>{t('notifications.title')}</span>
        {freshIds.length > 0 && <button type="button" onClick={onMarkAllRead}>{t('notifications.markAllRead')}</button>}
      </div>
      <div className="notifications-list">
        {notifications && notifications.length > 0 ? (
          notifications.map((notif) => {
            const routable = !!notificationRoute(notif);
            return (
              <div
                key={notif.id}
                className={`notification-item${fresh.has(notif.id) ? ' unread' : ''}`}
                onClick={() => handleNotificationClick(notif)}
                style={{ cursor: routable ? 'pointer' : 'default' }}
                role={routable ? 'button' : undefined}
                tabIndex={routable ? 0 : undefined}
                onKeyDown={(e) => { if (routable && (e.key === 'Enter' || e.key === ' ')) handleNotificationClick(notif); }}
              >
                <p>{renderNotificationText(notif, t, t('dateFormat.locale') || language)}</p>
                <span className="notification-time">{getTimeAgo(notif.createdAt || notif.timestamp)}</span>
              </div>
            );
          })
        ) : (
          <div className="notification-item empty">
            <p>{t('notifications.noNotifications') || 'No notifications'}</p>
          </div>
        )}
      </div>
    </div>
  );
};

export default NotificationDropdown;
