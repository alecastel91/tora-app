import React, { useRef } from 'react';
import { downscaleImageToDataUrl } from '../../utils/image';
import { appAlert } from '../../utils/dialogs';
import { useLanguage } from '../../contexts/LanguageContext';
import { serverErrorText } from '../../utils/errors';

// The booker's event photo on the booking page — usually the flyer, which
// rarely exists when the offer is sent. The image is downscaled here and
// re-normalized by the server, like a News post image. Until one is added
// the page shows the counterpart's profile photo.
const EventPhotoPicker = ({ hasPhoto, onPick, onRemove, busy = false }) => {
  const { t } = useLanguage();
  const inputRef = useRef(null);

  const pick = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      await onPick(await downscaleImageToDataUrl(file, { maxDimension: 1280, quality: 0.82 }));
    } catch (err) {
      appAlert(serverErrorText(err, t, t('bookings.eventPhotoFailed')));
    }
  };

  const remove = async () => {
    try {
      await onRemove();
    } catch (err) {
      appAlert(serverErrorText(err, t, t('bookings.eventPhotoFailed')));
    }
  };

  return (
    <div className="event-photo-row">
      <input ref={inputRef} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={pick} />
      <div className="min-w-0 flex-1">
        <p className="event-photo-row-title">{t('bookings.eventPhoto')}</p>
        <p className="event-photo-row-hint">{t(hasPhoto ? 'bookings.eventPhotoHint' : 'bookings.eventPhotoLater')}</p>
      </div>
      <div className="event-photo-row-actions">
        <button type="button" className="btn btn-outline btn-sm" disabled={busy} onClick={() => inputRef.current?.click()}>
          {t(hasPhoto ? 'bookings.changeEventPhoto' : 'bookings.addEventPhoto')}
        </button>
        {hasPhoto && (
          <button type="button" className="btn btn-outline btn-sm" disabled={busy} onClick={remove}>
            {t('bookings.removeEventPhoto')}
          </button>
        )}
      </div>
    </div>
  );
};

export default EventPhotoPicker;
