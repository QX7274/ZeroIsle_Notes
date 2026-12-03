from django.urls import path

from .views import SupportFeedbackView

app_name = 'support'

urlpatterns = [
    path('feedback/', SupportFeedbackView.as_view(), name='feedback'),
]
