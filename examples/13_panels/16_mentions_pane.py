"""Mentions pane: candles on top, daily mention counts in a histogram below.

The counts say how many posts mention an asset on each day. By default they are
mock data and no network is used. With ``--api`` they come from the AssetFeed
API, with the key taken from the ``ASSETFEED_API_KEY`` environment variable.
It asks for 7 days; ``--days`` or ``ASSETFEED_DAYS`` asks for more, if the key
includes it. The API data is delayed, so the chart ends on the last day that
arrived, which can be before yesterday. API reference:
https://assetfeed.com/market-data/api?utm_source=github&utm_medium=pr&utm_campaign=integrations&utm_content=pylightcharts

AssetFeed provides no prices. The candles are synthetic unless you pass your own
daily OHLC file with ``--csv`` (columns: date or time, open, high, low, close).

Run::

    python examples/13_panels/16_mentions_pane.py
    python examples/13_panels/16_mentions_pane.py --check      # data only
    python examples/13_panels/16_mentions_pane.py --snapshot mentions.png
    python examples/13_panels/16_mentions_pane.py --api --asset-class stock \\
        --identifier AAPL --csv my_aapl_daily.csv
"""
from __future__ import annotations

import argparse
import datetime as dt
import importlib
import json
import os
import random
import sys
import urllib.error
import urllib.parse
import urllib.request

# Use the pylightcharts of this repository when run from a checkout.
_REPO = os.path.dirname(os.path.dirname(os.path.dirname(
    os.path.abspath(__file__))))
if os.path.isdir(os.path.join(_REPO, 'pylightcharts')):
    sys.path.insert(0, _REPO)

import pandas as pd                                          # noqa: E402

API_URL = 'https://api.assetfeed.com/api/v2/get_chart_data'
ASSET_CLASSES = ('crypto', 'stock', 'etf', 'forex', 'commodity')
DAYS = 7
ALLOWED_DAYS = (3, 7, 14, 30, 90, 180, 365)
SERIES_NAME = 'Mentions per day'
OHLC = ['open', 'high', 'low', 'close']


def mock_response() -> dict:
    """Invented data in the shape of ``get_chart_data``, two days behind."""
    last = dt.date.today() - dt.timedelta(days=2)
    values = [420, 515, 480, 310, 295, 560, 610]
    return {
        'success': True,
        'data': {
            'asset': {'class': 'crypto', 'identifier': 'bitcoin',
                      'name': 'Bitcoin'},
            'kind': 'mentions',
            'days': DAYS,
            'series': [
                {'date': (last - dt.timedelta(days=DAYS - 1 - i)).isoformat(),
                 'value': value}
                for i, value in enumerate(values)],
        },
    }


def fetch_mentions(asset_class: str, identifier: str, api_key: str,
                   opener=urllib.request.urlopen, days: int = DAYS) -> dict:
    query = urllib.parse.urlencode({
        'class': asset_class, 'identifier': identifier,
        'kind': 'mentions', 'days': days})
    request = urllib.request.Request(
        f'{API_URL}?{query}', headers={'User-Agent': 'pylightcharts-example'})
    # not forwarded if the server ever redirects to another host
    request.add_unredirected_header('X-Api-Token', api_key)
    with opener(request, timeout=30) as response:
        return json.load(response)


def refusal_message(error: urllib.error.HTTPError) -> str | None:
    """Plain words for a refused or used-up key, ``None`` for other errors."""
    if error.code == 401:
        return 'the API key was not accepted, check ASSETFEED_API_KEY'
    if error.code == 422:
        return 'there are no mention counts for this asset, check --identifier'
    if error.code == 429:
        return 'this key has no requests left for now, try again later'
    if error.code != 403:
        return None
    try:
        code = json.load(error)['error']['code']
    except (KeyError, TypeError, ValueError, AttributeError):
        code = None
    if code == 'tier_restricted':
        return 'this key does not include that many days, use 7 or fewer'
    return 'access was refused for this key'


def requested_days(value: str | None) -> int:
    """``--days`` or ``ASSETFEED_DAYS`` as an allowed number, 7 if unset."""
    if not value:
        return DAYS
    if value.strip().isdigit() and int(value) in ALLOWED_DAYS:
        return int(value)
    raise ValueError(f'days must be one of {", ".join(map(str, ALLOWED_DAYS))}')


def parse_mentions(payload: dict) -> tuple:
    """``(asset name, [(date, count), ...])``. A null day is left out, not zero."""
    try:
        if not payload['success']:
            raise ValueError('the API did not return success')
        data = payload['data']
        points = sorted((point['date'], point['value'])
                        for point in data['series']
                        if point['value'] is not None)
        name = data['asset']['name']
    except (KeyError, TypeError) as error:
        raise ValueError(f'unexpected response: {error!r}') from error
    if not points:
        raise ValueError('no mention counts for this asset')
    return name, points


def sample_candles(dates: list, seed: int = 7) -> pd.DataFrame:
    """Synthetic daily candles for the given dates (not real prices)."""
    rng = random.Random(seed)
    rows, close = [], 100.0
    for day in dates:
        opened, close = close, close + rng.uniform(-3, 3)
        rows.append({'time': day, 'open': opened,
                     'high': max(opened, close) + rng.uniform(0, 2),
                     'low': min(opened, close) - rng.uniform(0, 2),
                     'close': close})
    return pd.DataFrame(rows).round(2)


def load_candles(path: str, dates: list) -> pd.DataFrame:
    """Read your own daily candles, starting at the first day with mentions."""
    frame = pd.read_csv(path).rename(columns=str.lower)
    frame = frame.rename(columns={'date': 'time'})
    missing = [name for name in ['time', *OHLC] if name not in frame]
    if missing:
        raise ValueError(f'{path}: missing columns {", ".join(missing)}')
    frame['time'] = pd.to_datetime(frame['time']).dt.strftime('%Y-%m-%d')
    if frame['time'].duplicated().any():
        raise ValueError(f'{path}: expected one candle per day')
    frame = frame[frame['time'] >= dates[0]].sort_values('time')
    if not set(frame['time']) & set(dates):
        raise ValueError(f'{path}: no candles for {dates[0]} to {dates[-1]}')
    return frame[['time', *OHLC]].reset_index(drop=True)


def _with_dates(frame: pd.DataFrame) -> pd.DataFrame:
    """``time`` as ``datetime64[ns]``, the unit the chart converts from.

    With pandas 3, plain date strings are parsed at a coarser resolution and
    land on the wrong times on the axis.
    """
    return frame.assign(
        time=pd.to_datetime(frame['time']).astype('datetime64[ns]'))


def build(chart, name: str, points: list, candles: pd.DataFrame, note: str):
    """Draw candles in pane 0 and the mention counts in pane 1."""
    chart.legend(visible=True, text=f'{name} mentions | {note}')
    chart.set(_with_dates(candles))
    histogram = chart.add_series(
        'Histogram', SERIES_NAME, pane_index=1,
        color='rgba(41, 98, 255, 0.7)', price_line_visible=False,
        price_format={'type': 'volume'})
    histogram.set(_with_dates(
        pd.DataFrame(points, columns=['time', SERIES_NAME])))
    chart.set_pane_stretch(0, 3)
    chart.set_pane_stretch(1, 1)
    chart.fit()
    return histogram


def main() -> None:
    parser = argparse.ArgumentParser(
        description='Candles with a daily mentions pane')
    parser.add_argument('--api', action='store_true',
                        help='load counts from AssetFeed (ASSETFEED_API_KEY)')
    parser.add_argument('--asset-class', choices=ASSET_CLASSES,
                        default='crypto', help='used with --api')
    parser.add_argument('--identifier', default='bitcoin',
                        help='used with --api, e.g. bitcoin or AAPL')
    parser.add_argument('--days', default=os.environ.get('ASSETFEED_DAYS'),
                        help='days of history with --api (default 7)')
    parser.add_argument('--csv', help='your own daily OHLC file')
    parser.add_argument('--check', action='store_true', help='data only')
    parser.add_argument('--snapshot', metavar='PNG', default=None)
    args = parser.parse_args()

    try:
        if args.api:
            key = os.environ.get('ASSETFEED_API_KEY')
            if not key:
                sys.exit('--api needs the ASSETFEED_API_KEY environment variable')
            payload = fetch_mentions(args.asset_class, args.identifier, key,
                                     days=requested_days(args.days))
        else:
            payload = mock_response()
        name, points = parse_mentions(payload)
        dates = [day for day, _ in points]
        candles = (load_candles(args.csv, dates) if args.csv
                   else sample_candles(dates))
    except urllib.error.HTTPError as error:
        reason = refusal_message(error)
        sys.exit(f'AssetFeed: {reason} (HTTP {error.code})' if reason
                 else f'could not load the data: {error}')
    except (OSError, ValueError) as error:
        sys.exit(f'could not load the data: {error}')

    note = ' | '.join([
        'AssetFeed data' if args.api else 'mock data',
        f'candles from {os.path.basename(args.csv)}' if args.csv
        else 'sample candles, not real prices'])

    if args.check:
        print(f'  {name}: {len(points)} days, {dates[0]} to {dates[-1]} ({note})')
        for day, value in points:
            print(f'  {day}  {value}')
        print('[example] mentions pane data OK')
        return

    binding = os.environ.get('PYLIGHTCHARTS_QT') or 'PySide6'
    os.environ['PYLIGHTCHARTS_QT'] = binding
    from pylightcharts.qt import prepare_qt

    prepare_qt(binding)
    QtCore = importlib.import_module(f'{binding}.QtCore')
    QtWidgets = importlib.import_module(f'{binding}.QtWidgets')
    from pylightcharts import QtChart

    app = QtWidgets.QApplication(sys.argv)
    chart = QtChart()
    build(chart, name, points, candles, note)

    view = chart.get_webview()
    view.resize(1000, 640)
    view.show()
    if args.snapshot:
        def shoot() -> None:
            view.grab().save(args.snapshot)
            print(f'[example] saved screenshot: {args.snapshot}')
            app.quit()

        QtCore.QTimer.singleShot(3000, shoot)
    app.exec()


if __name__ == '__main__':
    main()
