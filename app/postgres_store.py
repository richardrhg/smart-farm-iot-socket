"""Durable storage for validated reports. Timestamps are indexed by receipt time."""
from datetime import timedelta

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb


RETENTION = timedelta(days=7)
REPORT_COLUMNS = 'request_id, field_id, device_id, reported_at, received_at, readings, source, reply_sent_at'


class PostgresStore:
    def __init__(self, database_url):
        self.database_url = database_url
        self.connection = None
        self.last_record = None  # row id, used by mark_replied
        self.last_report = None  # the report as a dict, for listeners
        self.alert_started = {}

    def connect(self):
        return psycopg.connect(self.database_url, autocommit=True, row_factory=dict_row,
                               connect_timeout=3, options='-c statement_timeout=3500 -c timezone=UTC')

    def db(self):
        if self.connection is None or self.connection.closed:
            self.connection = self.connect()
        return self.connection

    def start(self):
        self.db().execute('''
            CREATE TABLE IF NOT EXISTS farm_reports (
                id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
                request_id text NOT NULL,
                field_id text NOT NULL,
                device_id text NOT NULL,
                reported_at timestamptz NOT NULL,
                received_at timestamptz NOT NULL,
                readings jsonb NOT NULL,
                source jsonb,
                reply_sent_at timestamptz
            )
        ''')
        for statement in (
            'CREATE INDEX IF NOT EXISTS farm_reports_field_recent ON farm_reports (field_id, received_at DESC, id DESC)',
            'CREATE INDEX IF NOT EXISTS farm_reports_device_recent ON farm_reports (field_id, device_id, received_at DESC, id DESC)',
            'CREATE INDEX IF NOT EXISTS farm_reports_retention ON farm_reports (received_at)',
        ):
            self.db().execute(statement)

    def close(self):
        if self.connection is not None:
            self.connection.close()

    def append(self, record):
        source = record.get('source')
        self.last_report = dict(record)
        self.last_record = self.db().execute('''
            INSERT INTO farm_reports
                (request_id, field_id, device_id, reported_at, received_at, readings, source, reply_sent_at)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s) RETURNING id
        ''', (record['request_id'], record['field_id'], record['device_id'], record['reported_at'],
              record['received_at'], Jsonb(record['readings']), Jsonb(source) if source is not None else None,
              record.get('reply_sent_at'))).fetchone()['id']

    def mark_replied(self, record_id, timestamp):
        self.db().execute('UPDATE farm_reports SET reply_sent_at = %s WHERE id = %s', (timestamp, record_id))

    def get_latest(self, field_id, device_id):
        row = self.db().execute(f'''
            SELECT {REPORT_COLUMNS} FROM farm_reports WHERE field_id = %s AND device_id = %s
            ORDER BY received_at DESC, id DESC LIMIT 1
        ''', (field_id, device_id)).fetchone()
        if row:
            row['reported_at'] = row['reported_at'].isoformat()
            row['received_at'] = row['received_at'].isoformat()
        return row

    def recent(self, field_id, limit):
        return self.db().execute(f'''
            SELECT {REPORT_COLUMNS} FROM farm_reports WHERE field_id = %s
            ORDER BY received_at DESC, id DESC LIMIT %s
        ''', (field_id, limit)).fetchall()

    def report_window(self, field_id, start, end, limit, before):
        params = (field_id, start, end)
        seek = ''
        if before is not None:
            seek = 'AND (received_at, id) < (%s, %s)'
            params += before
        with self.connect() as connection:
            return connection.execute(f'''
                SELECT id, {REPORT_COLUMNS} FROM farm_reports
                WHERE field_id = %s AND received_at >= %s AND received_at < %s {seek}
                ORDER BY received_at DESC, id DESC LIMIT %s
            ''', (*params, limit)).fetchall()

    def cleanup(self, now):
        with self.connect() as connection:
            while connection.execute('''
                DELETE FROM farm_reports WHERE id IN (
                    SELECT id FROM farm_reports WHERE received_at < %s ORDER BY received_at LIMIT 4000
                )
            ''', (now - RETENTION,)).rowcount == 4000:
                pass

    def history(self, field_id, device_id, metric, start, end, bucket_seconds):
        with self.connect() as connection:
            return connection.execute('''
                SELECT date_bin(make_interval(secs => %s), received_at, %s) AS at,
                       AVG((readings->>%s)::double precision) AS value, COUNT(*) AS samples
                FROM farm_reports
                WHERE field_id = %s AND device_id = %s AND received_at >= %s AND received_at < %s
                  AND readings ? %s
                GROUP BY at ORDER BY at
            ''', (bucket_seconds, start, metric, field_id, device_id, start, end, metric)).fetchall()
