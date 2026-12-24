FROM python:3.12.16-slim
WORKDIR /srv
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt \
 && useradd --system --uid 10001 --no-create-home farm
COPY app ./app
COPY live ./live
COPY clients/scenario_profiles.py ./clients/scenario_profiles.py
ENV PYTHONUNBUFFERED=1
USER 10001
EXPOSE 8000 5050
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1"]
