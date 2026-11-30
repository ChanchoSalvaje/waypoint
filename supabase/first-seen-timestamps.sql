-- Keep unknown legacy dates, but require valid UTC timestamps when supplied.
-- This also covers writers that bypass the application API.
alter table public.waypoint_records
  add constraint waypoint_lead_first_seen_utc check (
    table_key <> 'lead_inbox' or nullif(fields->>'fldbmu7ZS0udBOI0R', '') is null or (
      jsonb_typeof(fields->'fldbmu7ZS0udBOI0R') = 'string'
      and fields->>'fldbmu7ZS0udBOI0R' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]([.][0-9]{1,6})?Z$'
      and pg_input_is_valid(fields->>'fldbmu7ZS0udBOI0R', 'timestamp with time zone')
    )
  ),
  add constraint waypoint_opportunity_first_seen_utc check (
    table_key <> 'opportunities' or nullif(fields->>'fldGoCjcgaTFOwY8U', '') is null or (
      jsonb_typeof(fields->'fldGoCjcgaTFOwY8U') = 'string'
      and fields->>'fldGoCjcgaTFOwY8U' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]([.][0-9]{1,6})?Z$'
      and pg_input_is_valid(fields->>'fldGoCjcgaTFOwY8U', 'timestamp with time zone')
    )
  );
