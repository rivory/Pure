-- A large database to try the app on, and to measure it: 10,001 tables with
-- 100,000 columns in four schemas. Half of the foreign keys have no index, and
-- public.events has 1,000 partitions. It takes about a minute.
--
-- Run it in an empty database of a throwaway server, without a transaction
-- around it: it commits every 200 tables, or the locks would not fit.
--
--   createdb large && psql -d large -f scripts/large-database.sql
--
-- Afterwards: dropdb large
CREATE SCHEMA sales; CREATE SCHEMA billing; CREATE SCHEMA audit;
CREATE TABLE public.events (id bigint, at date NOT NULL, kind text NOT NULL DEFAULT 'x', actor_id int, payload jsonb, c5 text, c6 text, c7 text, c8 text, c9 text, PRIMARY KEY (id, at)) PARTITION BY RANGE (at);
DO $$
DECLARE
  s text; i int; names text[] := ARRAY['customer','order','invoice','payment','product','ticket','shipment','session','ledger','report'];
  t text;
BEGIN
  FOREACH s IN ARRAY ARRAY['public','sales','billing','audit'] LOOP
    FOR i IN 1..2250 LOOP
      t := names[1 + i % 10] || '_' || lpad(i::text, 4, '0');
      EXECUTE format('CREATE TABLE %I.%I (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, parent_id bigint, status text NOT NULL DEFAULT ''new'' CHECK (status <> ''''), amount numeric(12,2), email varchar(200), note text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz, flags int DEFAULT 0, extra_%s text)', s, t, i);
      IF i > 1 THEN
        EXECUTE format('ALTER TABLE %I.%I ADD FOREIGN KEY (parent_id) REFERENCES %I.%I (id)', s, t, s, names[1 + (i/3+1) % 10] || '_' || lpad((i/3+1)::text, 4, '0'));
      END IF;
      IF i % 2 = 0 THEN EXECUTE format('CREATE INDEX ON %I.%I (parent_id)', s, t); END IF;
      IF i % 200 = 0 THEN COMMIT; END IF;
    END LOOP;
    COMMIT;
  END LOOP;
  FOR i IN 0..999 LOOP
    EXECUTE format('CREATE TABLE public.events_p%s PARTITION OF public.events FOR VALUES FROM (%L) TO (%L)', lpad(i::text, 4, '0'), date '2020-01-01' + i, date '2020-01-01' + i + 1);
    IF i % 200 = 0 THEN COMMIT; END IF;
  END LOOP;
END $$;
ANALYZE;
