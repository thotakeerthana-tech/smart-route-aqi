"""
Feedback & Admin Analytics routes.

Public endpoints (no login needed to read):
    GET    /feedback          paginated reviews, newest first
    GET    /feedback/stats    average rating, total, 1-5 star distribution
    POST   /feedback/submit   submit a review (guests must give a name)
Owner-only (signed-in author of the review):
    PUT    /feedback/{id}     edit own review
    DELETE /feedback/{id}     delete own review (an admin key may also delete, for moderation)
Admin endpoint:  GET  /feedback/admin/stats  (requires X-Admin-Key header)
"""
from typing import Optional
from datetime import datetime, timezone, timedelta
import hmac

from fastapi import APIRouter, Depends, HTTPException, Header, Query, Response
from sqlalchemy.orm import Session
from sqlalchemy import func, distinct, text

from database.postgres import get_db
from database.schemas import (
    FeedbackCreate, FeedbackUpdate, FeedbackResponse, FeedbackItem, FeedbackListResponse,
    FeedbackStatsResponse, AdminStatsResponse, TimeWindowStats, DailyPoint,
)
from database.models import UserFeedback, JourneysPlanned, Profile, JourneyHistoryRecord
from auth.jwt_handler import get_current_user, get_optional_current_user
import os

router = APIRouter(
    prefix="/feedback",
    tags=["Feedback & Admin"]
)

# Admin secret pulled from env — falls back to "admin123" for dev convenience
ADMIN_SECRET = os.getenv("ADMIN_SECRET_KEY", "admin123")


# ── Helpers ──────────────────────────────────────────────────────────────────

def _now() -> datetime:
    return datetime.now(timezone.utc)


def _cutoff(days: int) -> datetime:
    return _now() - timedelta(days=days)


def _window_stats(db: Session, model, ts_col, filter_col=None, distinct_col=None) -> TimeWindowStats:
    """Generic helper that counts rows (or distinct values) in each time window."""
    def _count(since: Optional[datetime]) -> int:
        q = db.query(func.count(distinct(distinct_col)) if distinct_col is not None else func.count(model.id))
        q = q.filter(model.__class__ == model.__class__)  # no-op anchor
        if since:
            q = q.filter(ts_col >= since)
        return q.scalar() or 0

    # Re-build query properly
    def cnt(since):
        col = func.count(distinct(distinct_col)) if distinct_col is not None else func.count(model.id)
        q = db.query(col)
        if since:
            q = q.filter(ts_col >= since)
        return q.scalar() or 0

    return TimeWindowStats(
        last_24h=cnt(_cutoff(1)),
        last_7d=cnt(_cutoff(7)),
        last_30d=cnt(_cutoff(30)),
        all_time=cnt(None),
    )


# ── Public review helpers ─────────────────────────────────────────────────────

def _as_utc(dt: Optional[datetime]) -> Optional[datetime]:
    """SQLite hands back naive datetimes (stored as UTC). Tag them so the browser
    does not misread them as local time."""
    if dt is None:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _is_owner(record: UserFeedback, user: Optional[Profile]) -> bool:
    """Guest reviews (user_id NULL) are owned by nobody, so only an admin can remove them."""
    return (
        user is not None
        and record.user_id is not None
        and str(record.user_id) == str(user.profile_id)
    )


def _profile_names(db: Session, rows: list) -> dict:
    """Usernames for older rows saved before the username column existed."""
    ids = {
        int(r.user_id) for r in rows
        if not r.username and r.user_id and str(r.user_id).isdigit()
    }
    if not ids:
        return {}
    return {
        pid: name
        for pid, name in db.query(Profile.profile_id, Profile.username).filter(Profile.profile_id.in_(ids))
    }


def _display_name(record: UserFeedback, profile_names: dict) -> str:
    if record.username:
        return record.username
    if record.user_id and str(record.user_id).isdigit():
        name = profile_names.get(int(record.user_id))
        if name:
            return name
    if record.feedback_email:
        return record.feedback_email.split("@")[0]
    return "Anonymous"


def _to_item(record: UserFeedback, profile_names: dict, user: Optional[Profile]) -> FeedbackItem:
    return FeedbackItem(
        id=record.id,
        username=_display_name(record, profile_names),
        rating=record.rating,
        feedback_text=record.feedback_text,
        created_at=_as_utc(record.created_at),
        updated_at=_as_utc(record.updated_at),
        is_guest=record.user_id is None,
        is_owner=_is_owner(record, user),
    )


def _get_or_404(db: Session, feedback_id: int) -> UserFeedback:
    record = db.get(UserFeedback, feedback_id)
    if record is None:
        raise HTTPException(status_code=404, detail="Feedback not found")
    return record


# ── Submit Feedback ───────────────────────────────────────────────────────────

@router.post("/submit", response_model=FeedbackItem, status_code=201)
def submit_feedback(
    body: FeedbackCreate,
    db: Session = Depends(get_db),
    current_user: Optional[Profile] = Depends(get_optional_current_user),
):
    """Accept a star-rating + free-text feedback submission from any visitor.
    Signed-in users are identified by their account; guests must supply a name."""
    if current_user:
        user_id = str(current_user.profile_id)
        username = current_user.username
        feedback_email = current_user.email
    else:
        if not body.username:
            raise HTTPException(status_code=422, detail="Please enter your name.")
        user_id = None
        username = body.username
        feedback_email = body.email

    record = UserFeedback(
        user_id=user_id,
        username=username,
        rating=body.rating,
        feedback_text=body.feedback_text,
        page_url=body.page_url,
        feedback_email=feedback_email,
    )
    db.add(record)
    db.commit()
    db.refresh(record)
    return _to_item(record, {}, current_user)


# ── Read: list + statistics (public) ──────────────────────────────────────────

@router.get("", response_model=FeedbackListResponse)
def list_feedback(
    limit: int = Query(10, ge=1, le=100),
    offset: int = Query(0, ge=0),
    db: Session = Depends(get_db),
    current_user: Optional[Profile] = Depends(get_optional_current_user),
):
    """All feedback, newest first. Visible to everyone; `is_owner` marks the caller's own reviews."""
    total = db.query(func.count(UserFeedback.id)).scalar() or 0
    rows = (
        db.query(UserFeedback)
        .order_by(UserFeedback.created_at.desc(), UserFeedback.id.desc())
        .offset(offset)
        .limit(limit)
        .all()
    )
    names = _profile_names(db, rows)
    return FeedbackListResponse(
        items=[_to_item(r, names, current_user) for r in rows],
        total=total,
        limit=limit,
        offset=offset,
        has_more=offset + len(rows) < total,
    )


@router.get("/stats", response_model=FeedbackStatsResponse)
def feedback_stats(db: Session = Depends(get_db)):
    """Average rating, total submissions and the 1-5 star distribution, computed live from the database."""
    counts = dict(
        db.query(UserFeedback.rating, func.count(UserFeedback.id))
        .group_by(UserFeedback.rating)
        .all()
    )
    distribution = {star: int(counts.get(star, 0)) for star in range(1, 6)}
    total = sum(distribution.values())
    weighted = sum(star * n for star, n in distribution.items())
    return FeedbackStatsResponse(
        average_rating=round(weighted / total, 2) if total else 0.0,
        total_feedback=total,
        distribution=distribution,
    )


# ── Edit / Delete (owner only) ────────────────────────────────────────────────

@router.put("/{feedback_id}", response_model=FeedbackItem)
def update_feedback(
    feedback_id: int,
    body: FeedbackUpdate,
    db: Session = Depends(get_db),
    current_user: Profile = Depends(get_current_user),
):
    """Only the signed-in author may edit a review. Everyone else gets 403."""
    record = _get_or_404(db, feedback_id)
    if not _is_owner(record, current_user):
        raise HTTPException(status_code=403, detail="You can only edit your own feedback.")
    record.rating = body.rating
    record.feedback_text = body.feedback_text
    record.updated_at = _now()
    db.commit()
    db.refresh(record)
    return _to_item(record, {}, current_user)


@router.delete("/{feedback_id}", status_code=204)
def delete_feedback(
    feedback_id: int,
    x_admin_key: str = Header(default=""),
    db: Session = Depends(get_db),
    current_user: Optional[Profile] = Depends(get_optional_current_user),
):
    """The author may delete their own review. An admin (X-Admin-Key) may remove any review."""
    record = _get_or_404(db, feedback_id)
    is_admin = bool(x_admin_key) and hmac.compare_digest(x_admin_key.encode(), ADMIN_SECRET.encode())
    if not (is_admin or _is_owner(record, current_user)):
        if current_user is None:
            raise HTTPException(status_code=401, detail="Please sign in to delete your feedback.")
        raise HTTPException(status_code=403, detail="You can only delete your own feedback.")
    db.delete(record)
    db.commit()
    return Response(status_code=204)


# ── Admin Stats ───────────────────────────────────────────────────────────────

@router.get("/admin/stats", response_model=AdminStatsResponse)
def admin_stats(
    x_admin_key: str = Header(default=""),
    db: Session = Depends(get_db),
):
    """Return analytics counts for the admin dashboard.
    Requires the X-Admin-Key header to match ADMIN_SECRET_KEY env var."""
    if x_admin_key != ADMIN_SECRET:
        raise HTTPException(status_code=403, detail="Invalid or missing admin key")

    now = _now()
    cutoffs = {
        "last_24h": now - timedelta(hours=24),
        "last_7d":  now - timedelta(days=7),
        "last_30d": now - timedelta(days=30),
    }

    def profile_count(since=None):
        q = db.query(func.count(Profile.profile_id))
        if since:
            q = q.filter(Profile.created_at >= since)
        return q.scalar() or 0

    def active_users_count(since=None):
        """Distinct profile_ids that planned at least 1 journey in the window."""
        q = db.query(func.count(distinct(JourneyHistoryRecord.profile_id))).filter(
            JourneyHistoryRecord.profile_id != 0
        )
        if since:
            q = q.filter(JourneyHistoryRecord.created_at >= since)
        return q.scalar() or 0

    def journeys_count(since=None):
        q = db.query(func.count(JourneyHistoryRecord.id))
        if since:
            q = q.filter(JourneyHistoryRecord.created_at >= since)
        return q.scalar() or 0

    def feedback_count(since=None):
        q = db.query(func.count(UserFeedback.id))
        if since:
            q = q.filter(UserFeedback.created_at >= since)
        return q.scalar() or 0

    # New accounts stats
    new_accounts = TimeWindowStats(
        last_24h=profile_count(cutoffs["last_24h"]),
        last_7d=profile_count(cutoffs["last_7d"]),
        last_30d=profile_count(cutoffs["last_30d"]),
        all_time=profile_count(),
    )

    # Active users stats
    active_users = TimeWindowStats(
        last_24h=active_users_count(cutoffs["last_24h"]),
        last_7d=active_users_count(cutoffs["last_7d"]),
        last_30d=active_users_count(cutoffs["last_30d"]),
        all_time=active_users_count(),
    )

    # Journeys planned stats
    journeys_planned = TimeWindowStats(
        last_24h=journeys_count(cutoffs["last_24h"]),
        last_7d=journeys_count(cutoffs["last_7d"]),
        last_30d=journeys_count(cutoffs["last_30d"]),
        all_time=journeys_count(),
    )

    # Feedback stats
    feedback_stats = TimeWindowStats(
        last_24h=feedback_count(cutoffs["last_24h"]),
        last_7d=feedback_count(cutoffs["last_7d"]),
        last_30d=feedback_count(cutoffs["last_30d"]),
        all_time=feedback_count(),
    )

    # Accounts that never planned a journey
    total_accounts = profile_count()
    active_all = active_users_count()
    never_planned = max(0, total_accounts - active_all)

    # Daily breakdown for last 30 days sparkline chart
    daily_last_30: list[DailyPoint] = []
    for days_ago in range(29, -1, -1):
        day_start = (now - timedelta(days=days_ago)).replace(hour=0, minute=0, second=0, microsecond=0)
        day_end   = day_start + timedelta(days=1)

        j_count = db.query(func.count(JourneyHistoryRecord.id)).filter(
            JourneyHistoryRecord.created_at >= day_start,
            JourneyHistoryRecord.created_at < day_end,
        ).scalar() or 0

        f_count = db.query(func.count(UserFeedback.id)).filter(
            UserFeedback.created_at >= day_start,
            UserFeedback.created_at < day_end,
        ).scalar() or 0

        daily_last_30.append(DailyPoint(
            date=day_start.date().isoformat(),
            journeys=j_count,
            feedback=f_count,
        ))

    return AdminStatsResponse(
        new_accounts=new_accounts,
        active_users=active_users,
        journeys_planned=journeys_planned,
        feedback=feedback_stats,
        never_planned=never_planned,
        total_accounts=total_accounts,
        daily_last_30=daily_last_30,
    )


# ── Enhanced Admin Stats v2 (includes MongoDB + recent feedback) ──────────────

@router.get("/admin/stats/extended")
def admin_stats_extended(
    x_admin_key: str = Header(default=""),
    db: Session = Depends(get_db),
):
    """Extended stats including MongoDB collection counts, recent feedback, OAuth users, location count."""
    if x_admin_key != ADMIN_SECRET:
        raise HTTPException(status_code=403, detail="Invalid or missing admin key")

    from database.mongo import route_searches, recommendations
    from database.models import UserLocation

    # MongoDB counts
    try:
        mongo_route_searches = route_searches.count_documents({})
        mongo_recommendations = recommendations.count_documents({})
    except Exception:
        mongo_route_searches = 0
        mongo_recommendations = 0

    # Recent feedback (last 5)
    recent_fb = (
        db.query(UserFeedback)
        .order_by(UserFeedback.created_at.desc())
        .limit(5)
        .all()
    )
    recent_feedback_list = [
        {
            "id": f.id,
            "rating": f.rating,
            "text": (f.feedback_text[:120] + "…") if len(f.feedback_text) > 120 else f.feedback_text,
            "created_at": f.created_at.isoformat() if f.created_at else None,
            "user_id": f.user_id,
            "email": f.feedback_email,
        }
        for f in recent_fb
    ]

    # Google OAuth users
    google_users = db.query(func.count(Profile.profile_id)).filter(
        Profile.google_id.isnot(None)
    ).scalar() or 0

    # Users with location saved
    location_count = db.query(func.count(UserLocation.id)).scalar() or 0

    return {
        "mongodb": {
            "route_searches": mongo_route_searches,
            "recommendations": mongo_recommendations,
        },
        "google_oauth_users": google_users,
        "users_with_location": location_count,
        "recent_feedback": recent_feedback_list,
    }


# ── Admin Users List ─────────────────────────────────────────────────────────

@router.get("/admin/users")
def admin_users_list(
    x_admin_key: str = Header(default=""),
    db: Session = Depends(get_db),
):
    """Return detailed list of registered users for the admin modal."""
    if x_admin_key != ADMIN_SECRET:
        raise HTTPException(status_code=403, detail="Invalid or missing admin key")

    profiles = db.query(Profile).order_by(Profile.created_at.desc()).all()
    user_list = []
    for p in profiles:
        loc_str = None
        if p.location:
            loc_str = f"{p.location.city or ''}, {p.location.country or ''}".strip(", ")
        
        user_list.append({
            "profile_id": p.profile_id,
            "username": p.username,
            "email": p.email,
            "age": p.age,
            "created_at": p.created_at.isoformat() if p.created_at else None,
            "last_login": p.last_login.isoformat() if getattr(p, 'last_login', None) else None,
            "is_google": bool(getattr(p, 'google_id', None)),
            "avatar_url": getattr(p, 'avatar_url', None),
            "location": loc_str or "Not tracked yet",
            "journey_count": db.query(func.count(JourneyHistoryRecord.id)).filter(JourneyHistoryRecord.profile_id == p.profile_id).scalar() or 0
        })

    return {"users": user_list, "total": len(user_list)}
