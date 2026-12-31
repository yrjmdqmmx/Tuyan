FROM python:3.12-slim

# Headless matplotlib, no .pyc clutter, unbuffered logs.
ENV MPLBACKEND=Agg \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

WORKDIR /app

# System libs matplotlib needs at runtime (freetype/png). build-essential is
# only needed transiently for any source wheels, then removed to slim the image.
RUN apt-get update \
    && liberation_package=fonts-liberation \
    && if [ -n "$(apt-cache show fonts-liberation2 2>/dev/null)" ]; then liberation_package=fonts-liberation2; fi \
    && apt-get install -y --no-install-recommends \
        libfreetype6 libpng16-16 fonts-noto-cjk "$liberation_package" \
    && grep -Eiq 'SIL OPEN FONT LICENSE|SIL-1.1|OFL-1.1' /usr/share/doc/fonts-liberation*/copyright \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY app.py production_auth.py render_worker.py result_protocol.py ./

# Keep the font index in the image, outside the runtime /tmp mount. Children
# copy only the JSON index into their own writable matplotlib directories.
RUN --network=none MPLCONFIGDIR=/app/mpl-cache python -c "import matplotlib.font_manager" \
    && test -s /app/mpl-cache/fontlist-*.json \
    && chmod -R a-w /app/mpl-cache

# Non-root user. The child render process inherits this uid; combined with the
# RLIMIT_* caps and a deployment-level no-egress boundary this is the intended
# posture (the single-host Compose firewall and gVisor runtime).
RUN useradd --create-home --uid 10001 plot
USER plot

# Exercise the packaged spawn/pipe path without egress.
RUN --network=none python -c "from render_worker import run_render; result = run_render('import matplotlib.pyplot as plt\nplt.plot([0,1])', vector_output=True); assert result['ok'], result.get('error')"

EXPOSE 8000

CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8000"]
