"""Tests for ``examples/13_panels/16_mentions_pane.py`` (no window, no network)."""
import datetime as dt
import importlib.util
import io
import json
import os
import pathlib
import subprocess
import sys
import urllib.error
import urllib.parse

import pytest

from pylightcharts.headless import HeadlessChart

ROOT = pathlib.Path(__file__).resolve().parents[1]
SCRIPT = ROOT / 'examples' / '13_panels' / '16_mentions_pane.py'


@pytest.fixture(scope='module')
def example():
    spec = importlib.util.spec_from_file_location('mentions_pane', SCRIPT)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _response(values=(120, 135, 128, 90, 84, 150, 162)):
    """Seven daily points ending the day before yesterday, as the API sends them."""
    last = dt.date.today() - dt.timedelta(days=2)
    days = [last - dt.timedelta(days=6 - i) for i in range(7)]
    return {
        'success': True,
        'data': {
            'asset': {'class': 'crypto', 'identifier': 'bitcoin', 'name': 'Bitcoin'},
            'kind': 'mentions',
            'unit': 'mentions per day',
            'days': 7,
            'series': [{'date': day.isoformat(), 'value': value}
                       for day, value in zip(days, values)],
        },
        'meta': None,
    }


class _Opener:
    def __init__(self, payload):
        self.payload = payload
        self.requests = []

    def __call__(self, request, timeout):
        self.requests.append(request)
        return io.BytesIO(json.dumps(self.payload).encode('utf-8'))


def test_request_asks_for_seven_days_of_mentions(example):
    opener = _Opener(_response())
    payload = example.fetch_mentions('stock', 'AAPL', 'test-key', opener=opener)

    request = opener.requests[0]
    url = urllib.parse.urlsplit(request.full_url)
    assert url.netloc == 'api.assetfeed.com'
    assert url.path == '/api/v2/get_chart_data'
    assert dict(urllib.parse.parse_qsl(url.query)) == {
        'class': 'stock', 'identifier': 'AAPL', 'kind': 'mentions', 'days': '7'}
    assert request.get_header('X-api-token') == 'test-key'
    assert payload == _response()


def test_parse_keeps_the_dates_that_arrived(example):
    name, points = example.parse_mentions(_response())

    assert name == 'Bitcoin'
    assert len(points) == 7
    assert points[-1] == (
        (dt.date.today() - dt.timedelta(days=2)).isoformat(), 162)


def test_null_days_are_left_out_not_drawn_as_zero(example):
    _, points = example.parse_mentions(
        _response((120, 135, None, 90, 84, 150, None)))

    assert [value for _, value in points] == [120, 135, 90, 84, 150]


@pytest.mark.parametrize('payload', [
    {'success': False, 'data': None},
    {'success': True, 'data': {'series': []}},
    _response((None,) * 7),
    [],
])
def test_unusable_responses_are_reported(example, payload):
    with pytest.raises(ValueError):
        example.parse_mentions(payload)


def test_build_puts_mentions_in_the_lower_pane(example):
    name, points = example.parse_mentions(_response())
    candles = example.sample_candles([day for day, _ in points])
    chart = HeadlessChart(width=900, height=600)

    histogram = example.build(chart, name, points, candles, 'mock data')

    assert histogram.pane_index == 1
    assert list(histogram.data['value']) == [value for _, value in points]
    assert len(chart.candle_data) == 7
    # both panes must sit on the real calendar days (epoch seconds, UTC)
    expected = [int(dt.datetime.fromisoformat(day)
                    .replace(tzinfo=dt.timezone.utc).timestamp())
                for day, _ in points]
    assert list(chart.candle_data['time']) == expected
    assert list(histogram.data['time']) == expected
    # the lower pane needs its own visible scale to read the counts from
    script = chart.to_scripts()
    assert '"Histogram"' in script
    assert '"priceScaleId"' not in script.split('"Histogram"', 1)[1].split('\n')[0]


def test_sample_candles_are_valid_and_match_the_dates(example):
    dates = [day for day, _ in example.parse_mentions(_response())[1]]
    candles = example.sample_candles(dates)

    assert list(candles['time']) == dates
    assert (candles['high'] >= candles[['open', 'close']].max(axis=1)).all()
    assert (candles['low'] <= candles[['open', 'close']].min(axis=1)).all()


def _write_csv(path, days):
    rows = ['date,open,high,low,close']
    rows += [f'{day.isoformat()},10,12,9,11' for day in days]
    path.write_text('\n'.join(rows) + '\n', encoding='utf-8')
    return str(path)


def test_csv_candles_are_trimmed_to_the_mention_window(example, tmp_path):
    today = dt.date.today()
    path = _write_csv(tmp_path / 'ohlc.csv',
                      [today - dt.timedelta(days=30 - i) for i in range(31)])
    dates = [day for day, _ in example.parse_mentions(_response())[1]]

    candles = example.load_candles(path, dates)

    assert candles['time'].iloc[0] == dates[0]
    # newer candles stay: the mention data is simply behind them
    assert candles['time'].iloc[-1] == today.isoformat()


def test_csv_without_the_mention_days_is_rejected(example, tmp_path):
    path = _write_csv(tmp_path / 'old.csv', [dt.date(2020, 1, 1)])
    dates = [day for day, _ in example.parse_mentions(_response())[1]]

    with pytest.raises(ValueError, match='no candles'):
        example.load_candles(path, dates)


def _run(*args, **extra_env):
    env = {k: v for k, v in os.environ.items() if k != 'ASSETFEED_API_KEY'}
    env.update(PYTHONIOENCODING='utf-8', **extra_env)
    return subprocess.run([sys.executable, str(SCRIPT), *args], env=env,
                          capture_output=True, text=True, encoding='utf-8')


def test_check_mode_uses_mock_data_by_default():
    result = _run('--check')

    assert result.returncode == 0, result.stderr[-800:]
    assert 'mock data' in result.stdout
    assert 'mentions pane data OK' in result.stdout


def test_api_flag_without_a_key_stops_with_a_message():
    result = _run('--check', '--api')

    assert result.returncode != 0
    assert 'ASSETFEED_API_KEY' in result.stderr


def test_readme_lists_the_example():
    readme = (SCRIPT.parent / 'README.md').read_text(encoding='utf-8')

    assert '16_mentions_pane.py' in readme


@pytest.mark.parametrize('status, code, expected', [
    (401, 'invalid_api_key', 'was not accepted'),
    (403, 'tier_restricted', 'does not include that many days'),
    (429, 'credits_exhausted', 'no requests left'),
    (422, 'unavailable', 'no mention counts for this asset'),
])
def test_refused_or_used_up_key_is_explained(
        example, monkeypatch, status, code, expected):
    body = json.dumps({'success': False, 'error': {'code': code}}).encode()

    def refuse(asset_class, identifier, api_key, days):
        raise urllib.error.HTTPError(
            example.API_URL, status, 'refused', {}, io.BytesIO(body))

    monkeypatch.setattr(example, 'fetch_mentions', refuse)
    monkeypatch.setenv('ASSETFEED_API_KEY', 'test-key')
    monkeypatch.delenv('ASSETFEED_DAYS', raising=False)
    monkeypatch.setattr(sys, 'argv', ['example', '--api', '--check'])
    with pytest.raises(SystemExit) as stopped:
        example.main()
    assert expected in str(stopped.value)


def test_days_can_be_raised(example):
    opener = _Opener(_response())
    example.fetch_mentions('crypto', 'bitcoin', 'test-key', opener=opener,
                           days=example.requested_days('30'))
    query = urllib.parse.urlsplit(opener.requests[0].full_url).query
    assert urllib.parse.parse_qs(query)['days'] == ['30']
    assert example.requested_days(None) == 7
    with pytest.raises(ValueError):
        example.requested_days('10')
