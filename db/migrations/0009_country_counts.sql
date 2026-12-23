-- Countries, counted (apm_geo; docs/COUNTRY_COUNTS.md): per day, how many
-- registrations and how many active accounts came from each country. Only the
-- count: no address, account or device is kept with a country.
CREATE TABLE IF NOT EXISTS country_daily (
  day     DATE    NOT NULL,
  kind    TEXT    NOT NULL CHECK (kind IN ('registration', 'active')),
  country TEXT    NOT NULL CHECK (country ~ '^([A-Z]{2}|\?\?)$'),
  n       INTEGER NOT NULL CHECK (n > 0),
  PRIMARY KEY (day, kind, country)
);
