# frozen_string_literal: true

# The rig only: no request limits. A bridge relays every letter of every
# room it is in through one account's token, which the stock limit (300
# requests in five minutes) would stop within a few messages.
Rack::Attack.enabled = false
