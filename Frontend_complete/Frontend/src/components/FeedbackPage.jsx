import React, { useCallback, useRef, useState } from 'react';
import { FeedbackWidget } from './FeedbackWidget';
import { UserReviews } from './UserReviews';

/**
 * Feedback tab: the submit form, followed by live statistics and every user's reviews.
 * A successful submission bumps `refreshKey`, which makes <UserReviews> re-fetch from the
 * backend — no page reload needed.
 */
export const FeedbackPage = ({ currentUser, routeData }) => {
  const [refreshKey, setRefreshKey] = useState(0);
  const reviewsRef = useRef(null);

  const handleSubmitted = useCallback(() => {
    setRefreshKey((k) => k + 1);
    // Bring the (refreshed) list into view so the user sees their review appear.
    setTimeout(() => reviewsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 150);
  }, []);

  return (
    <div className="ur-page">
      <div className="widget-card ur-form-card">
        <FeedbackWidget routeData={routeData} currentUser={currentUser} onSubmitted={handleSubmitted} />
      </div>
      <div className="widget-card ur-reviews-card" ref={reviewsRef}>
        <UserReviews refreshKey={refreshKey} />
      </div>
    </div>
  );
};

export default FeedbackPage;
