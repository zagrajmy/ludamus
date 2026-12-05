from ludamus.pacts.session_buckets import BucketColor, SessionBucketData

# NOTE: Polish literals, not translation keys. A bucket name is organizer
# text that survives a rename, and an event created under an English UI must
# not disagree with the next one on the name of the same step.
DEFAULT_SESSION_BUCKETS = (
    SessionBucketData(
        name="Oczekujące", order=0, icon="inbox", color=BucketColor.WARNING
    ),
    SessionBucketData(
        name="Rezerwa", order=1, icon="pause-circle", color=BucketColor.INFO
    ),
    SessionBucketData(
        name="Odrzucone", order=2, icon="x-circle", color=BucketColor.DANGER
    ),
    SessionBucketData(
        name="Zaakceptowane", order=3, icon="check-circle", color=BucketColor.SUCCESS
    ),
)
