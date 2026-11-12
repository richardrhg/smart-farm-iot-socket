FROM python:3.12-slim
WORKDIR /srv
COPY clients ./clients
ENV PYTHONUNBUFFERED=1
ENTRYPOINT ["python", "-m", "clients.sim_client"]
