# Oddělené prostředí SádroSvět

- Produkční web: `https://sadrosvet.cz`, GitHub `main`, samostatný produkční projekt Netlify.
- Staging: `https://test.sadrosvet.cz`, GitHub `develop`, samostatný projekt Netlify s vlastní sadou proměnných a vlastní databází Supabase.
- Sites: `https://sites.sadrosvet.cz` (prototyp, automaticky se neslučuje do GitHubu).

Staging musí mít `SADROSVET_ENV=staging`, `SADROSVET_STAGING_DB_REF` (ID samostatného testovacího projektu), tajné `SUPABASE_DATABASE_URL` odpovídající tomuto projektu, případně správnou CA, `STAGING_HTTP_PASSWORD` (minimálně 20 znaků; HTTP Basic uživatel staging), oddělené `LOCAL_ADMIN_USERNAME`, `LOCAL_ADMIN_PASSWORD`, `ADMIN_SESSION_SECRET`, a `SITE_ORIGIN=https://test.sadrosvet.cz`. Nastavit pouze v testovacím projektu, nikoli do main či GitHubu. `COMGATE_TEST=true`; bez klíčů pro Comgate, Resend, Packeta API a GSC. Testovací objednávky lze po ověření povolit pomocí `ENABLE_REAL_CHECKOUT=true`; data a sklad zůstávají výhradně v testovací databázi, automatické odesílání je vypnuté. Na připojení reálných sandbox integrací je nutná samostatná kontrola.

Změny vyvíjet v `feature/*` a slučovat do `develop` přes pull request. Po testech a schválení založit PR z develop do main. Před nasazením zkontrolovat případné kompatibilní databázové migrace, zálohu, výsledky CI a funkčnost plateb/dopravy. Produkční nasazení spouští pouze main; nesmí se přenášet testovací data nebo tajné hodnoty. Netlify rollback vrací kód, nikoli stav databáze; migrace musí být zpětně kompatibilní nebo mít zvláštní plán návratu.

Testovací DB založit pomocí historických DDL migrací v `db/migrations` v pořadí názvů, s vynecháním historického katalogového snapshotu; naplnit jen fiktivní produkty. Zapnout RLS aplikačních tabulek, odebrat PUBLIC/anon/authenticated práva a nepoužívat produkční zálohy ani přenos zákaznických dat. Nezapínat migrační přepínače původního produkčního přesunu.

Neprodukční Netlify build bez explicitního staging nastavení selže, aby nebyla použita produkční DB. Staging ověřuje připojení pouze k dedikovanému projektu a nikdy nezpracovává produkční migrační zálohu.
