FROM python:3.12-slim
WORKDIR /app
COPY backend/clients/sim_client.py /app/sim_client.py
ENV PYTHONUNBUFFERED=1
ENTRYPOINT ["python", "sim_client.py"]
