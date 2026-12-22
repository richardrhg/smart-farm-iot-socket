FROM python:3.12.16-slim
WORKDIR /srv
RUN pip install --no-cache-dir paho-mqtt==2.1.0 \
 && useradd --system --uid 10001 --no-create-home farm
COPY clients ./clients
ENV PYTHONUNBUFFERED=1
# IoT certificate and key are bind-mounted read-only at runtime (/run/iot); never copied in.
USER 10001
ENTRYPOINT ["python", "-m", "clients.sim_client"]
