import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  deleteFeedback,
  fetchFeedback,
  fetchFeedbackStats,
  updateFeedback,
} from '../utils/feedbackApi';

const PAGE_SIZE = 10;
const MAX_PAGE = 100; // backend cap per request

const stars = (n) => '★'.repeat(n) + '☆'.repeat(5 - n);

const formatDate = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ''
    : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
};

/* ── Statistics: average, total, 1–5 star distribution ── */
function ReviewStats({ stats }) {
  if (!stats) return <div className="ur-stats ur-skeleton" aria-busy="true" />;

  const { average_rating: avg, total_feedback: total, distribution } = stats;
  return (
    <div className="ur-stats">
      <div className="ur-stats-summary">
        <div className="ur-avg-number">{total ? avg.toFixed(1) : '–'}</div>
        <div className="ur-avg-stars" aria-label={`Average rating ${avg.toFixed(1)} out of 5`}>
          {stars(Math.round(avg))}
        </div>
        <div className="ur-total">
          {total} {total === 1 ? 'review' : 'reviews'}
        </div>
      </div>

      <div className="ur-dist" role="list" aria-label="Rating distribution">
        {[5, 4, 3, 2, 1].map((star) => {
          const count = distribution?.[star] ?? 0;
          const pct = total ? Math.round((count / total) * 100) : 0;
          return (
            <div className="ur-dist-row" role="listitem" key={star}>
              <span className="ur-dist-label">{star} ★</span>
              <div className="ur-dist-track">
                <div className="ur-dist-fill" style={{ width: `${pct}%` }} />
              </div>
              <span className="ur-dist-count">
                {count} <small>({pct}%)</small>
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ── One review (read mode, or inline edit mode for the author) ── */
function ReviewCard({ item, onSaved, onDeleted }) {
  const [editing, setEditing] = useState(false);
  const [rating, setRating] = useState(item.rating);
  const [text, setText] = useState(item.feedback_text);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const startEdit = () => {
    setRating(item.rating);
    setText(item.feedback_text);
    setError('');
    setEditing(true);
  };

  const save = async () => {
    if (!text.trim()) {
      setError('Please write a short message.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await updateFeedback(item.id, { rating, feedback_text: text.trim() });
      setEditing(false);
      await onSaved();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!window.confirm('Delete your review? This cannot be undone.')) return;
    setBusy(true);
    setError('');
    try {
      await deleteFeedback(item.id);
      await onDeleted();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <article className={`ur-card ${item.is_owner ? 'ur-card-mine' : ''}`}>
      <div className="ur-avatar" aria-hidden="true">
        {(item.username || '?').trim().charAt(0).toUpperCase()}
      </div>

      <div className="ur-body">
        <header className="ur-head">
          <div className="ur-who">
            <span className="ur-name">{item.username}</span>
            {item.is_owner && <span className="ur-badge ur-badge-you">You</span>}
            {item.is_guest && <span className="ur-badge">Guest</span>}
          </div>
          {!editing && (
            <span className="ur-stars" aria-label={`${item.rating} out of 5 stars`}>
              {stars(item.rating)}
            </span>
          )}
        </header>

        {editing ? (
          <div className="ur-edit">
            <div className="ur-edit-stars" role="radiogroup" aria-label="Rating">
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  role="radio"
                  aria-checked={rating === n}
                  aria-label={`${n} star${n > 1 ? 's' : ''}`}
                  className={`ur-edit-star ${rating >= n ? 'on' : ''}`}
                  onClick={() => setRating(n)}
                >
                  ★
                </button>
              ))}
            </div>
            <textarea
              className="fb-textarea"
              rows={4}
              maxLength={2000}
              value={text}
              onChange={(e) => setText(e.target.value)}
              aria-label="Edit your review"
            />
            {error && <div className="ur-error">{error}</div>}
            <div className="ur-actions">
              <button type="button" className="fb-reset-btn" onClick={() => setEditing(false)} disabled={busy}>
                Cancel
              </button>
              <button type="button" className="fb-submit-btn ur-save" onClick={save} disabled={busy}>
                {busy ? 'Saving…' : 'Save changes'}
              </button>
            </div>
          </div>
        ) : (
          <>
            <p className="ur-text">{item.feedback_text}</p>
            <footer className="ur-foot">
              <time dateTime={item.created_at}>{formatDate(item.created_at)}</time>
              {item.updated_at && <span className="ur-edited">· edited</span>}
              {item.is_owner && (
                <span className="ur-owner-actions">
                  <button type="button" className="ur-link" onClick={startEdit} disabled={busy}>
                    Edit
                  </button>
                  <button type="button" className="ur-link ur-link-danger" onClick={remove} disabled={busy}>
                    Delete
                  </button>
                </span>
              )}
            </footer>
            {error && <div className="ur-error">{error}</div>}
          </>
        )}
      </div>
    </article>
  );
}

/* ── Statistics + paginated list. `refreshKey` changes → reload from the backend. ── */
export function UserReviews({ refreshKey = 0 }) {
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');

  const loadedCount = useRef(0);
  const requestId = useRef(0);

  // Reload stats + the first N reviews (N keeps whatever the user had already expanded).
  const reload = useCallback(async () => {
    const id = ++requestId.current;
    const limit = Math.min(Math.max(loadedCount.current, PAGE_SIZE), MAX_PAGE);
    try {
      const [list, s] = await Promise.all([fetchFeedback({ limit, offset: 0 }), fetchFeedbackStats()]);
      if (id !== requestId.current) return; // a newer request superseded this one
      setItems(list.items);
      setTotal(list.total);
      setStats(s);
      loadedCount.current = list.items.length;
      setError('');
    } catch (err) {
      if (id !== requestId.current) return;
      setError(err.message);
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    reload();
  }, [reload, refreshKey]);

  const loadMore = async () => {
    setLoadingMore(true);
    try {
      const page = await fetchFeedback({ limit: PAGE_SIZE, offset: items.length });
      setItems((prev) => {
        const seen = new Set(prev.map((i) => i.id));
        const merged = [...prev, ...page.items.filter((i) => !seen.has(i.id))];
        loadedCount.current = merged.length;
        return merged;
      });
      setTotal(page.total);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoadingMore(false);
    }
  };

  return (
    <section className="ur-section" aria-labelledby="ur-title">
      <div className="ur-header">
        <div>
          <div className="fb-hero-eyebrow ur-eyebrow">
            <span className="fb-hero-dot" /> Community
          </div>
          <h2 id="ur-title" className="ur-title">User Reviews</h2>
        </div>
        <button type="button" className="fb-reset-btn" onClick={reload}>
          ↻ Refresh
        </button>
      </div>

      <ReviewStats stats={stats} />

      {error && (
        <div className="fb-error-banner" role="alert">
          <span>⚠️</span> {error}
        </div>
      )}

      {loading ? (
        <div className="ur-empty" aria-busy="true">Loading reviews…</div>
      ) : items.length === 0 && !error ? (
        <div className="ur-empty">
          <div className="ur-empty-icon">💬</div>
          No reviews yet. Be the first to share your experience!
        </div>
      ) : (
        <div className="ur-list">
          {items.map((item) => (
            <ReviewCard key={item.id} item={item} onSaved={reload} onDeleted={reload} />
          ))}
        </div>
      )}

      {items.length < total && (
        <div className="ur-more">
          <button type="button" className="fb-reset-btn" onClick={loadMore} disabled={loadingMore}>
            {loadingMore ? 'Loading…' : `Show more (${total - items.length} remaining)`}
          </button>
        </div>
      )}
    </section>
  );
}

export default UserReviews;
