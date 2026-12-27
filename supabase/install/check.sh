#!/usr/bin/env bash
# 빈 DB 에 order.txt 순서대로 SQL 을 한 번 넣어 본다.
# 연결은 PGHOST·PGPORT·PGUSER·PGPASSWORD 로 준다. 시험용 DB 하나(strive_install_check)를 새로 만들며, 운영 DB 에 연결하지 않는다.
set -euo pipefail
cd "$(dirname "$0")/.."
case "${PGHOST:-}" in *supabase*) echo "운영 서버에서는 실행하지 않습니다"; exit 1;; esac
DB=strive_install_check
Q="psql -X -q -v ON_ERROR_STOP=1"
export PGOPTIONS="-c client_min_messages=warning"
$Q -d postgres -c "drop database if exists $DB" -c "create database $DB"
$Q -d $DB -f install/stub.sql
files=$(grep -vE '^(#|$)' install/order.txt)
for f in $files; do
  # pg_cron·pg_net 은 시험 서버에 없어 대역을 쓴다
  sed -E 's/^create extension.*(pg_cron|pg_net|supabase_vault).*$//I' "$f" | $Q -d $DB -1 -f - >/dev/null || { echo "실패: $f"; exit 1; }
done
$Q -d $DB -At -F ' ' -c "select '표', count(*) from pg_tables where schemaname='public' union all select '함수', count(*) from pg_proc where pronamespace='public'::regnamespace union all select '권한 규칙', count(*) from pg_policies union all select '저장 공간', count(*) from storage.buckets"
[ "$($Q -d $DB -At -c "select count(*) from pg_tables where schemaname='public' and not rowsecurity")" = 0 ] || { echo "권한 규칙(RLS)이 꺼진 표가 있습니다:"; $Q -d $DB -At -c "select tablename from pg_tables where schemaname='public' and not rowsecurity"; exit 1; }
echo "설치 확인 완료"
