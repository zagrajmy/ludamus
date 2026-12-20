from threading import Condition

# Long enough that a request which is not blocked on a lock reaches the
# rendezvous in time; a request blocked on one never does, and the other then
# goes on alone after this many seconds.
_RENDEZVOUS_SECONDS = 2
_CONTENDERS = 2


class Rendezvous:
    # Holds the first two arrivals until both are there, so each request has
    # read the state it decides on before either writes. A request that is
    # serialised behind a row lock never arrives; the first then goes on alone.
    def __init__(self) -> None:
        self._condition = Condition()
        self._arrived = 0
        self._open = True

    def __call__(self) -> None:
        with self._condition:
            if not self._open:
                return
            self._arrived += 1
            if self._arrived == _CONTENDERS:
                self._open = False
                self._condition.notify_all()
                return
            self._condition.wait_for(
                lambda: not self._open, timeout=_RENDEZVOUS_SECONDS
            )
            self._open = False
