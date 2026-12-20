# frozen_string_literal: true

# A text an account keeps here for its hadron clients: a device's public
# keys (kind `device`, served to anyone) or a piece of account data (kind
# `account_data`, served to the account alone). The server reads neither.
class PortableRecord < ApplicationRecord
  MAX_BODY = 512.kilobytes

  belongs_to :account

  validates :body, length: { maximum: MAX_BODY }
  validates :key, length: { maximum: 255 }
end
