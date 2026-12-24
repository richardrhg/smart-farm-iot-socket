"""Environment configuration and registered devices."""
import os
from dataclasses import dataclass

DEVICES = {
    'soil-01': ('soil', '土壤探針'),
    'weather-01': ('weather', '氣象站'),
    'rain-01': ('rain', '雨量計'),
    'irrigation-01': ('irrigation', '灌溉設備'),
}

@dataclass
class Settings:
    field_id: str = 'field-01'
    field_name: str = '示範農田'
    mode: str = 'demo'
    socket_host: str = '0.0.0.0'
    socket_port: int = 5050
    max_message_bytes: int = 16384
    cors_origins: tuple[str, ...] = ()
    demo_control_token: str = ''
    database_url: str = ''

    @property
    def offline_timeout(self):
        return 20 if self.mode == 'demo' else 180

    @classmethod
    def from_env(cls):
        mode = os.getenv('MODE', 'demo')
        if mode not in ('demo', 'normal'):
            raise ValueError('MODE must be demo or normal')
        return cls(field_id=os.getenv('FIELD_ID', 'field-01'),
                   field_name=os.getenv('FIELD_NAME', '示範農田'), mode=mode,
                   socket_host=os.getenv('SOCKET_HOST', '0.0.0.0'),
                   socket_port=int(os.getenv('SOCKET_PORT', '5050')),
                   cors_origins=tuple(x.strip() for x in os.getenv('CORS_ORIGINS', '').split(',') if x.strip()),
                   demo_control_token=os.getenv('DEMO_CONTROL_TOKEN', ''),
                   database_url=os.getenv('DATABASE_URL', ''))
