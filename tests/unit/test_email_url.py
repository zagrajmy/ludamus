import environ
import pytest
from django.core.exceptions import ImproperlyConfigured

from ludamus.edges.settings import email_encryption


def encryption(url: str) -> tuple[bool, bool]:
    return email_encryption(environ.Env.email_url_config(url))


class TestEmailEncryption:
    def test_plain_smtp_is_not_encrypted(self):
        assert encryption("smtp://user:secret@mail.example:25") == (False, False)

    @pytest.mark.parametrize("scheme", ("smtps", "smtp+tls"))
    def test_the_tls_schemes_start_tls(self, scheme: str):
        assert encryption(f"{scheme}://user:secret@mail.example:587") == (True, False)

    def test_the_ssl_scheme_connects_over_ssl(self):
        assert encryption("smtp+ssl://user:secret@mail.example:465") == (False, True)

    @pytest.mark.parametrize(
        ("query", "expected"),
        (
            ("email_use_tls=True", (True, False)),
            ("email_use_tls=1", (True, False)),
            ("email_use_tls=False", (False, False)),
            ("email_use_ssl=true", (False, True)),
            ("email_use_ssl=0", (False, False)),
        ),
    )
    def test_a_flag_in_the_query_means_what_it_says(
        self, query: str, expected: tuple[bool, bool]
    ):
        assert encryption(f"smtp://user:secret@mail.example:587?{query}") == expected

    @pytest.mark.parametrize(
        "query",
        (
            "tls=True",
            "ssl=True",
            "email_use_tls=yes",
            "email_use_tls=1&email_use_ssl=1",
        ),
    )
    def test_refuses_a_query_the_backend_would_ignore(self, query: str):
        with pytest.raises(ImproperlyConfigured):
            encryption(f"smtp://user:secret@mail.example:587?{query}")
