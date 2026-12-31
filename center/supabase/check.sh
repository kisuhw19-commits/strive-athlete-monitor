#!/usr/bin/env bash
# 센터용 SQL 시험: 빈 DB 에 공통 SQL → 01 → 02 → 03 → 04 → 05 → 06 을 넣고 check.py 를 돌린다.
# 시험용 DB(strive_install_check)만 새로 만들어 쓰고, 운영 DB 에 연결하지 않는다.
set -euo pipefail
case "${PGHOST:-}" in *supabase*) echo "운영 서버에서는 실행하지 않습니다"; exit 1;; esac
cd "$(dirname "$0")"
bash ../../supabase/install/check.sh
export PGOPTIONS="-c client_min_messages=warning"
for f in 01-tables.sql 02-functions.sql 03-more-functions.sql 04-consent.sql 05-whoop-schedule.sql 06-requests.sql; do
  sed -E 's/^create extension.*(pg_cron|pg_net).*$//I' "$f" | psql -X -q -v ON_ERROR_STOP=1 -d strive_install_check -1 -f - >/dev/null || { echo "실패: $f"; exit 1; }
done
python3 check.py
python3 ../../supabase/install/account-delete-check.py
python3 ../../supabase/install/signup-check.py
