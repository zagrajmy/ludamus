from django.db.models import Q, Value
from django.db.models.functions import Lower
from django.db.models.lookups import Exact


def has_email(address: str) -> Q:
    """Match the account at `address`, folded the way its unique index is.

    `email__iexact` folds with UPPER on Postgres, which no index covers, so
    it reads the whole table. The index is partial, hence the blank check.
    """
    return Q(Exact(Lower("email"), Lower(Value(address)))) & ~Q(email="")
