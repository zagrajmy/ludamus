"""WSGI config for ludamus project.

It exposes the WSGI callable as a module-level variable named ``application``.

For more information on this file, see
https://docs.djangoproject.com/en/5.2/howto/deployment/wsgi/
"""

import gc
import os

from django.core.wsgi import get_wsgi_application

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "ludamus.edges.settings")

application = get_wsgi_application()

# NOTE: everything alive at this point (Django, the apps, the models, every
# module the middleware imports) lives as long as the worker. Frozen, the
# cyclic collector stops walking that quarter of a million objects again on
# each collection, which cost a dense event page about 3 ms a request.
gc.freeze()
