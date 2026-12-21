from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import get_current_user
from app.models.entities import User
from app.services.metrics_service import compute_monitoring_metrics


router = APIRouter(prefix="/api/monitoring", tags=["monitoring"])


@router.get("")
def get_monitoring(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    return compute_monitoring_metrics(db)
