"""Currency and standard GST used for new financial documents."""
from contextlib import contextmanager
from contextvars import ContextVar
from decimal import Decimal, ROUND_HALF_UP

from .catalog import ValidationError

DEFAULT_CURRENCY = 'AUD'
GST_RATES = {'AUD': Decimal('0.10'), 'NZD': Decimal('0.15')}
CURRENCY_NAMES = {'AUD': 'Australian Dollar', 'NZD': 'New Zealand Dollar'}
_currency = ContextVar('organization_currency', default=DEFAULT_CURRENCY)
_document_currency = ContextVar('document_currency', default=None)


def rounded_unit_price(value):
    price = Decimal(value)
    if price.as_tuple().exponent < -2:
        return format(price.quantize(Decimal('.01'), rounding=ROUND_HALF_UP), 'f')
    return value


def validate_currency(code):
    if not isinstance(code, str) or code not in GST_RATES:
        raise ValidationError('Choose AUD or NZD.')
    return code


def document_currency(fields):
    return validate_currency(fields.get('currency', DEFAULT_CURRENCY))


def current_currency():
    return _document_currency.get() or _currency.get()


def uses_nz_business_details(currency=None):
    return _currency.get() == 'NZD' or (currency or current_currency()) == 'NZD'


def business_number_label(australian='ABN', currency=None):
    return 'NZBN' if uses_nz_business_details(currency) else australian


def dollar_symbol():
    return 'NZ$' if current_currency() == 'NZD' else '$'


@contextmanager
def use_currency(code):
    token = _currency.set(validate_currency(code))
    try:
        yield
    finally:
        _currency.reset(token)


@contextmanager
def use_document_currency(code):
    """Use the saved denomination for amounts while retaining the organisation's registration label."""
    token = _document_currency.set(validate_currency(code))
    try:
        yield
    finally:
        _document_currency.reset(token)
