#!/bin/sh
set -eu

# x11vnc's legacy password file accepts exactly eight ASCII characters.
if [ -z "${VNC_PASSWORD:-}" ]; then
    echo "VNC_PASSWORD is required (8 ASCII letters, digits, '_' or '-')." >&2
    exit 64
fi
if [ "${#VNC_PASSWORD}" -ne 8 ]; then
    echo "VNC_PASSWORD must contain exactly 8 characters." >&2
    exit 64
fi
case "$VNC_PASSWORD" in
    *[!A-Za-z0-9_-]*)
        echo "VNC_PASSWORD may contain only ASCII letters, digits, '_' and '-'." >&2
        exit 64
        ;;
esac

if [ -z "${BROWSER_API_TOKEN:-}" ] || [ "${#BROWSER_API_TOKEN}" -lt 32 ]; then
    echo "BROWSER_API_TOKEN is required and must contain at least 32 characters." >&2
    exit 64
fi

umask 077
/usr/bin/x11vnc -storepasswd "$VNC_PASSWORD" /run/vnc.pass >/dev/null
unset VNC_PASSWORD
exec /usr/bin/supervisord -n -c /etc/supervisor/conf.d/giselle.conf
