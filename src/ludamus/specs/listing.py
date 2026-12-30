"""Business invariants for board listings."""

from datetime import timedelta

# An open listing nobody closed is stale after this long; reopening restarts it.
LISTING_OPEN_FOR = timedelta(days=30)

# How many listings one author may publish or reopen within each window.
LISTING_OPEN_LIMITS = (
    (timedelta(minutes=1), 1),
    (timedelta(hours=1), 6),
    (timedelta(days=1), 24),
)

# Drafts are free of the limits above. This cap is far past what a person
# writes by hand, so whoever reaches it is a script.
LISTING_CREATE_WINDOW = timedelta(days=1)
LISTING_CREATE_LIMIT = 100

# Interested has no real limit; this only stops a script.
LISTING_RESPOND_WINDOW = timedelta(minutes=1)
LISTING_RESPOND_LIMIT = 10
