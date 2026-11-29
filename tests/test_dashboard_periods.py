"""Reporting periods use the viewer's calendar for both widgets and their records."""
from datetime import datetime, timezone
import unittest
from unittest.mock import Mock, patch

from estimator.catalog import ValidationError
from estimator.dashboard_data import DashboardData, validate_config
from tests.test_dashboard_data import ADMIN, TECH, eq, widget


class DashboardPeriodTests(unittest.TestCase):
    def setUp(self):
        self.projects, self.contacts = Mock(), Mock()
        self.data = DashboardData(self.contacts, self.projects, None)
        self.contacts.list.return_value = {'leads': [], 'converted_leads': []}

    def query(self, widgets, instant, zone='Australia/Sydney'):
        with patch('estimator.dashboard_data.datetime', wraps=datetime) as clock:
            clock.now.return_value = datetime.fromisoformat(instant).astimezone(timezone.utc)
            result = self.data.query(ADMIN, {'timezone': zone, 'widgets': widgets})
            clock.now.assert_called_once_with(timezone.utc)
            return result['results']

    def test_last_month_intersects_work_order_filters_and_drill_with_dst(self):
        def order(identity, created, client='Acme', status='Draft'):
            return {'id': identity, 'project_id': 'project', 'kind': 'work_order',
                    'fields': {'details': {'client': client}, 'order': {}}, 'status': status,
                    'created_at': created, 'updated_at': '2026-11-01', 'grand_total': '12.50'}

        documents = [
            order('september', '2026-09-30T13:59:59Z'),
            order('october-first', '2026-09-30T14:00:00Z'),  # Midnight at UTC+10
            order('draft', '2026-10-15', 'Other'),
            order('october-last', '2026-10-31T12:59:59Z', status='On Hold'),
            order('november', '2026-10-31T13:00:00Z'),  # Midnight at UTC+11
            order('unknown', None), order('invalid', 'no date'),
            order('wrong-client-and-status', '2026-10-15', 'Other', 'On Hold'),
        ]
        self.projects.commercial_register.return_value = {
            'documents': documents, 'scan_pending': False, 'error_count': 0, 'unavailable_sources': []}
        config = {'filters': [eq('status', 'Draft'), eq('client', 'Acme')], 'filter_mode': 'or',
                  'date_period': {'field': 'created_at', 'preset': 'last_month'}}
        widgets = [
            widget('total', 'work_orders', measure='sum', **config),
            widget('chart', 'work_orders', 'bar', dimension='status', **config),
            {**widget('drill', 'work_orders', 'table', columns=['client', 'status'], **config),
             'drill': [eq('status', 'Draft')]},
            widget('all', 'work_orders'),
            widget('updated', 'work_orders', date_period={'field': 'updated_at', 'preset': 'last_month'}),
        ]
        result = self.query(widgets, '2026-10-31T13:00:00Z')
        self.assertEqual(result['total']['date_period'], {**config['date_period'], 'start': '2026-10-01', 'end': '2026-10-31'})
        self.assertEqual((result['total']['count'], result['total']['value']), (3, '37.50'))
        groups = {item['key']: item['value'] for item in result['chart']['groups']}
        self.assertEqual((groups['Draft'], groups['On Hold']), (2, 1))
        self.assertEqual({row['link']['id'] for row in result['drill']['rows']}, {'october-first', 'draft'})
        self.assertEqual(result['all']['count'], len(documents))
        self.assertEqual(result['updated']['count'], 0)
        utc = self.query(widgets, '2026-10-31T13:00:00Z', 'UTC')
        self.assertEqual((utc['total']['date_period']['end'], utc['total']['count']), ('2026-09-30', 2))

    def test_relative_calendar_boundaries_and_rollover(self):
        presets = ['this_month', 'last_month', 'last_7_days', 'last_30_days', 'this_year']
        requests = [widget(preset, date_period={'field': 'created_at', 'preset': preset}) for preset in presets]
        result = self.query(requests, '2023-12-31T14:00:00Z')
        expected = [('2024-01-01', '2024-01-31'), ('2023-12-01', '2023-12-31'),
                    ('2023-12-26', '2024-01-01'), ('2023-12-03', '2024-01-01'), ('2024-01-01', '2024-12-31')]
        for preset, bounds in zip(presets, expected):
            with self.subTest(preset=preset):
                period = result[preset]['date_period']
                self.assertEqual((period['start'], period['end']), bounds)
        result = self.query(requests, '2024-03-07T00:00:00Z')
        self.assertEqual(result['last_month']['date_period']['end'], '2024-02-29')
        self.assertEqual(result['last_7_days']['date_period']['start'], '2024-03-01')

    def test_custom_same_day_preserves_date_only_fields(self):
        self.contacts.list.return_value['leads'] = [
            {'id': 'a', 'status': 'New', 'follow_up_date': '2024-02-29'},
            {'id': 'b', 'status': 'New', 'follow_up_date': '2024-03-01'}, {'id': 'c', 'status': 'New'}]
        period = {'field': 'follow_up_date', 'preset': 'custom', 'start': '2024-02-29', 'end': '2024-02-29'}
        requests = [widget('followups', kind='table', columns=['follow_up_date'], date_period=period)]
        for zone in ('America/Los_Angeles', 'Australia/Sydney'):
            with self.subTest(zone=zone):
                result = self.query(requests, '2026-01-01T00:00:00Z', zone)['followups']
                self.assertEqual([row['id'] for row in result['rows']], ['a'])
                self.assertEqual(result['date_period'], period)

    def test_rejects_invalid_ranges_before_register_access(self):
        custom = {'field': 'created_at', 'preset': 'custom', 'start': '2024-02-29', 'end': '2024-03-01'}
        invalid = [None, [], {}, {**custom, 'field': 'status'}, {**custom, 'field': 'other'},
                   {**custom, 'preset': []}, {**custom, 'end': '2024-02-28'}, {**custom, 'start': '2023-02-29'},
                   {**custom, 'end': '20240301'}, {**custom, 'preset': 'this_month'},
                   {'field': 'created_at', 'preset': 'custom'}, {'field': 'created_at', 'preset': 'unknown'}]
        for period in invalid:
            with self.subTest(period=period), self.assertRaises(ValidationError):
                validate_config('aggregate', {'source': 'work_orders', 'date_period': period})
        request = {'widgets': [widget('test', 'work_orders', date_period=invalid[0])]}
        self.assertEqual(self.data.query(ADMIN, request)['results']['test']['state'], 'invalid')
        self.assertEqual(self.data.query(TECH, request)['results']['test']['state'], 'restricted')
        self.projects.commercial_register.assert_not_called()
