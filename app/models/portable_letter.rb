# frozen_string_literal: true

# An item of an account's `messages` collection: the Create of a Letter
# (a hadron to-device message), as it was delivered. `uri` is the
# activity's id, `sender` the handle of whoever this server saw deliver it.
class PortableLetter < ApplicationRecord
  CONTEXT = [
    'https://www.w3.org/ns/activitystreams',
    {
      'portable' => 'urn:io.element.portable:',
      'seekItem' => { '@id' => 'https://purl.archive.org/socialweb/seekitem#seekItem', '@type' => '@id' },
      'Letter' => 'portable:Letter',
      'Device' => 'portable:Device',
      'deviceId' => 'portable:deviceId',
    },
  ].freeze

  belongs_to :account

  validates :body, length: { maximum: 2 * PortableRecord::MAX_BODY }

  # Keep the activity `body` for `recipient`, and tell its clients on the
  # streaming API.
  def self.deliver!(recipient, sender_handle, body, uri)
    letter = create!(account: recipient, sender: sender_handle, body: body, uri: uri)
    RedisConnection.with { |redis| redis.publish("timeline:#{recipient.id}", { event: :'portable.letter', payload: letter.id.to_s }.to_json) }
    letter
  end
end
