# frozen_string_literal: true

# A to-device message waiting for an account's hadron clients. `sender` is
# the handle (user@domain) of whoever this server saw deliver it.
class PortableLetter < ApplicationRecord
  CONTEXT = [
    'https://www.w3.org/ns/activitystreams',
    {
      'portable' => 'urn:io.element.portable:',
      'Letter' => 'portable:Letter',
      'Device' => 'portable:Device',
      'deviceId' => 'portable:deviceId',
    },
  ].freeze

  belongs_to :account

  validates :body, length: { maximum: PortableRecord::MAX_BODY }

  # Keep `body` for `recipient`, and tell its clients on the streaming API.
  def self.deliver!(recipient, sender_handle, body)
    letter = create!(account: recipient, sender: sender_handle, body: body)
    RedisConnection.with { |redis| redis.publish("timeline:#{recipient.id}", { event: :'portable.letter', payload: letter.id.to_s }.to_json) }
    letter
  end
end
