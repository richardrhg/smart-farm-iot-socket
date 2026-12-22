"""Alert transition notifications from the IoT Rule.

Delivery is at-least-once: SNS and DynamoDB are not one transaction, and Lambda
retries a failed invocation, so a rare duplicate Email is possible. Suppression
state is saved only after SNS accepts the message, so a failed send is retried.
"""
import json
import os
import time
from datetime import datetime, timezone

import boto3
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
    save_state(table, device, signature, timestamp)
    return {'changed': True, 'kind': kind}
