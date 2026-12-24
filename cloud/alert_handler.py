"""Alert transition notifications from the IoT Rule.

Delivery is at-least-once: SNS and DynamoDB are not one transaction, and Lambda
retries a failed invocation, so a rare duplicate Email is possible. Suppression
state is saved only after SNS accepts the message, so a failed send is retried.
Telegram is sent after that with a few quick retries, best effort: a final
failure is logged and never blocks or repeats the Email. A retry after a lost
reply can, rarely, repeat the message.
"""
import json
import os
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError

RETENTION_SECONDS = 7 * 24 * 3600
STATE_KEY = 'STATE'
LABELS = {
    'LOW_SOIL_MOISTURE': '土壤含水率過低',
    'HIGH_AIR_TEMPERATURE': '氣溫過高',
    'LOW_TANK_LEVEL': '水箱水位過低',
    'HEAVY_RAIN': '豪大雨',
    'DEVICE_OFFLINE': '設備離線',
}
DEVICES = {'soil-01': '土壤探針', 'weather-01': '氣象站', 'rain-01': '雨量計', 'irrigation-01': '灌溉設備'}
READINGS = {
    'soil_moisture': ('土壤含水率', '%'), 'soil_temperature': ('土壤溫度', '°C'),
    'air_temperature': ('氣溫', '°C'), 'relative_humidity': ('相對濕度', '%'),
    'rainfall_rate': ('降雨強度', ' mm/h'), 'rainfall_past_hour': ('過去一小時雨量', ' mm'),
    'tank_level': ('水箱水位', '%'), 'flow_rate': ('流量', ' L/min'), 'pump_on': ('幫浦', ''),
}
TELEGRAM_TIMEOUTS = (4, 6, 8)  # seconds per attempt; must fit the Lambda timeout in farm.yaml
TAIPEI = timezone(timedelta(hours=8))


def utc_ts(value):
    moment = datetime.fromisoformat(value)
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=timezone.utc)
    return moment.astimezone(timezone.utc).isoformat(timespec='milliseconds')


def parse(event):
    try:
        device, request_id = event['device_id'], event['request_id']
        timestamp = utc_ts(event['ts'])
        codes = event.get('alert_codes') or []
        if not isinstance(device, str) or not isinstance(request_id, str) or not isinstance(codes, list):
            return None
    except (KeyError, TypeError, ValueError):
        return None
    active = ['DEVICE_OFFLINE'] if event.get('status') == 'offline' else sorted(
        {code for code in codes if code in LABELS and code != 'DEVICE_OFFLINE'})
    return device, request_id, timestamp, active


def save_state(table, device, signature, timestamp):
    try:
        table.update_item(Key={'device_id': device, 'ts': STATE_KEY},
            UpdateExpression='SET signature=:s, last_ts=:ts, expires_at=:ttl',
            ConditionExpression='attribute_not_exists(last_ts) OR last_ts <= :ts',
            ExpressionAttributeValues={':s': signature, ':ts': timestamp,
                                       ':ttl': int(time.time()) + RETENTION_SECONDS})
        return True
    except ClientError as exc:
        if exc.response['Error']['Code'] != 'ConditionalCheckFailedException':
            raise
        return False  # a newer event already won


def describe_readings(readings):
    lines = []
    for key, (label, unit) in READINGS.items():
        value = readings.get(key) if isinstance(readings, dict) else None
        if isinstance(value, bool):
            lines.append(f"・{label}：{'開啟' if value else '關閉'}")
        elif isinstance(value, (int, float)):
            lines.append(f'・{label}：{value:.1f}{unit}')
    return lines


def post_telegram(request):
    for attempt, timeout in enumerate(TELEGRAM_TIMEOUTS, 1):
        try:
            with urllib.request.urlopen(request, timeout=timeout):
                return
        except OSError as exc:  # includes URLError, HTTPError and timeouts
            status = getattr(exc, 'code', None)
            permanent = status is not None and status != 429 and status < 500
            if permanent or attempt == len(TELEGRAM_TIMEOUTS):
                raise
            print(json.dumps({'telegram_retry': attempt, 'reason': status or type(exc).__name__}))
            time.sleep(attempt)


def send_telegram(device, kind, summary, timestamp, readings, offline):
    """Best effort. Never log the exception text or URL: the URL contains the bot token."""
    name = os.environ.get('TELEGRAM_PARAMETER')
    if not name:
        return
    try:
        ssm = boto3.client('ssm', config=Config(connect_timeout=2, read_timeout=2, retries={'max_attempts': 0}))
        target = json.loads(ssm.get_parameter(Name=name, WithDecryption=True)['Parameter']['Value'])
        when = datetime.fromisoformat(timestamp).astimezone(TAIPEI).strftime('%m/%d %H:%M:%S')
        text = (f"{'🚨 農田警示' if kind == 'alert' else '✅ 恢復正常'}\n"
                f'設備：{DEVICES.get(device, device)}（{device}）\n狀況：{summary}\n時間：{when}')
        values = describe_readings(readings)
        if values:
            text += '\n' + '\n'.join(['離線前最後數值：' if offline else '目前數值：', *values])
        request = urllib.request.Request(
            f"https://api.telegram.org/bot{target['token']}/sendMessage",
            json.dumps({'chat_id': target['chat_id'], 'text': text}).encode(),
            {'Content-Type': 'application/json'})
        post_telegram(request)
    except ClientError as exc:
        code = exc.response['Error']['Code']
        if code != 'ParameterNotFound':  # not set up is a normal state
            print(json.dumps({'telegram_failed': code}))
    except urllib.error.HTTPError as exc:
        print(json.dumps({'telegram_failed': exc.code}))
    except Exception as exc:
        print(json.dumps({'telegram_failed': type(exc).__name__}))


def handler(event, context):
    parsed = parse(event)
    if not parsed:
        print(json.dumps({'ignored': 'malformed event'}))
        return {'changed': False, 'ignored': True}  # retrying cannot fix bad input
    device, request_id, timestamp, active = parsed
    table = boto3.resource('dynamodb').Table(os.environ['ALERTS_TABLE'])
    signature = '|'.join(active)
    state = table.get_item(Key={'device_id': device, 'ts': STATE_KEY}, ConsistentRead=True).get('Item', {})
    if timestamp < state.get('last_ts', ''):
        return {'changed': False, 'out_of_order': True}
    previous = state.get('signature', '')
    if signature == previous:
        save_state(table, device, signature, timestamp)  # move last_ts so late older events stay ignored
        return {'changed': False}
    kind = 'alert' if active else 'recovered'
    if active or previous:
        table.put_item(Item={'device_id': device, 'ts': timestamp, 'kind': kind, 'alert_codes': active,
                             'previous_codes': previous.split('|') if previous else [],
                             'request_id': request_id, 'expires_at': int(time.time()) + RETENTION_SECONDS})
        text = '、'.join(LABELS[c] for c in active) if active else '警示已解除：' + '、'.join(
            LABELS.get(c, c) for c in previous.split('|'))
        boto3.client('sns').publish(
            TopicArn=os.environ['ALERT_TOPIC_ARN'], Subject=f'Smart Farm {device} {kind}',
            Message=json.dumps({'device_id': device, 'kind': kind, 'alerts': active, 'summary': text,
                                'ts': timestamp, 'request_id': request_id}, ensure_ascii=False))
    saved = save_state(table, device, signature, timestamp)
    if saved and (active or previous):
        send_telegram(device, kind, text, timestamp, event.get('readings'), 'DEVICE_OFFLINE' in active)
    return {'changed': True, 'kind': kind}
