"""Move database data URI images into configured image storage."""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app import create_app
from app.extensions import db
from app.models import MenuItem, Order, TeamMember
from app.storage import store_image_data_uri


def migrate():
    app = create_app()
    with app.app_context():
        changed = 0
        for model, field in ((MenuItem, "image_data"), (TeamMember, "photo_data")):
            for record in model.query.all():
                value = getattr(record, field)
                if value and value.startswith("data:image/"):
                    setattr(record, field, store_image_data_uri(value))
                    changed += 1
                    if changed % 25 == 0:
                        db.session.commit()
        for order in Order.query.filter(Order.custom_cake_details.isnot(None)).all():
            try:
                details = json.loads(order.custom_cake_details)
            except (TypeError, json.JSONDecodeError):
                continue
            image = details.get("reference_image") if isinstance(details, dict) else None
            if isinstance(image, str) and image.startswith("data:image/"):
                details["reference_image"] = store_image_data_uri(image)
                order.custom_cake_details = json.dumps(details)
                changed += 1
                if changed % 25 == 0:
                    db.session.commit()
        db.session.commit()
        print(f"Moved {changed} image(s) into {app.config.get('IMAGE_STORAGE')} storage.")


if __name__ == "__main__":
    migrate()
