from django.urls import path

from ludamus.gates.web.django.staff.cases import (
    StaffCaseAssignActionView,
    StaffCaseCloseActionView,
    StaffCaseDecideActionView,
    StaffCasePageView,
    StaffCaseReplyActionView,
    StaffCasesPageView,
)
from ludamus.gates.web.django.staff.erasure import (
    StaffEraseActionView,
    StaffErasurePageView,
)

urlpatterns = [
    path("cases/", StaffCasesPageView.as_view(), name="cases"),
    path("cases/<int:pk>/", StaffCasePageView.as_view(), name="case"),
    path("cases/<int:pk>/do/reply", StaffCaseReplyActionView.as_view(), name="reply"),
    path(
        "cases/<int:pk>/do/assign", StaffCaseAssignActionView.as_view(), name="assign"
    ),
    path(
        "cases/<int:pk>/do/decide", StaffCaseDecideActionView.as_view(), name="decide"
    ),
    path("cases/<int:pk>/do/close", StaffCaseCloseActionView.as_view(), name="close"),
    path("erasure/", StaffErasurePageView.as_view(), name="erasure"),
    path("erasure/<slug:slug>/do/erase", StaffEraseActionView.as_view(), name="erase"),
]
