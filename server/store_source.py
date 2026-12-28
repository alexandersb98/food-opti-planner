"""Mathem's row among the data sources (store products spec, "Data model"):
made once, by the first start with the store on, with its columns, and with
Price mapped to a cost attribute. From then on all of it is the user's: what
they unmap or delete does not come back. A column that the app reads since is
added by the next start, unmapped. No FastAPI."""

import logging
from itertools import chain, count

from sqlalchemy import Engine, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from . import models, source_loader, units
from .stores.base import MATHEM_COLUMNS, MATHEM_KEY, PRICE_KEY

logger = logging.getLogger("uvicorn.error")  # as in source_loader

NAME = "Mathem"
COST_NAME = "Cost"
COST_DECIMALS = 2
ATTEMPTS = 3


def ensure_mathem(engine: Engine) -> None:
    """Make the source if it is not there, or add the columns it lacks. Never stops the app, like a data
    file that does not load: a failure is logged, and the next start tries
    again."""
    for _ in range(ATTEMPTS):
        try:
            with Session(engine) as db:
                if _exists(db):
                    db.add_all(_missing(db))
                else:
                    _create(db)
                db.commit()
            return
        except IntegrityError:
            # Another start made the source or added the columns, or someone the
            # attribute, in the meantime: look again.
            continue
        except Exception:
            logger.exception("could not make the data source %s", NAME)
            return
    logger.error("could not make the data source %s: its names kept being taken", NAME)


def _exists(db: Session) -> bool:
    return db.scalar(select(models.DataSource.id).where(models.DataSource.key == MATHEM_KEY)) is not None


def _missing(db: Session) -> list[models.SourceColumn]:
    """The columns that the source was made without."""
    source_id = db.scalars(select(models.DataSource.id).where(models.DataSource.key == MATHEM_KEY)).one()
    there = set(db.scalars(select(models.SourceColumn.key).where(models.SourceColumn.source_id == source_id)))
    return [
        models.SourceColumn(source_id=source_id, key=column.key, name=column.name, unit=column.unit)
        for column in MATHEM_COLUMNS
        if column.key not in there
    ]


def _create(db: Session) -> None:
    source = models.DataSource(
        key=MATHEM_KEY, kind="store", name=NAME, colour=source_loader.next_colour(db),
        version="", imported_at=models.now(),
    )
    db.add(source)
    # First of all, as its unique key makes a second start wait here and then fail.
    db.flush()
    for column in MATHEM_COLUMNS:
        row = models.SourceColumn(source_id=source.id, key=column.key, name=column.name, unit=column.unit)
        if column.key == PRICE_KEY:
            row.attribute_id = _cost_attribute(db, column.unit).id
        db.add(row)
        db.flush()  # one by one, so that the ids follow the list's order


def _cost_attribute(db: Session, unit: str) -> models.Attribute:
    """The attribute named Cost if it is in `unit`, else a new one: "Cost", or
    where that name is taken by another unit "Cost (Mathem)", then "Cost
    (Mathem 2)" and so on. Names are compared exactly, as the attributes' are
    everywhere, so "cost" is another attribute."""
    for name in chain((COST_NAME, f"{COST_NAME} ({NAME})"), (f"{COST_NAME} ({NAME} {n})" for n in count(2))):
        attribute = db.scalar(select(models.Attribute).where(models.Attribute.name == name))
        if attribute is None:
            attribute = models.Attribute(name=name, unit=unit, decimals=COST_DECIMALS)
            db.add(attribute)
            db.flush()
            return attribute
        if units.ratio(unit, attribute.unit) == 1:
            return attribute
    raise AssertionError("unreachable: the names never end")
