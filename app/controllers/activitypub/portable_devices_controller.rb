# frozen_string_literal: true

# The public keys of an account's hadron devices, for other servers.
class ActivityPub::PortableDevicesController < ActivityPub::BaseController
  before_action :require_account_signature!, if: :authorized_fetch_mode?

  def show
    actor = ActivityPub::TagManager.instance.uri_for(@account)
    items = @account.portable_records.where(kind: 'device').map do |record|
      { 'type' => 'Device', 'deviceId' => record.key, 'attributedTo' => actor, 'mediaType' => 'application/json', 'content' => record.body }
    end

    render json: {
      '@context' => PortableLetter::CONTEXT,
      'id' => "#{actor}/portable_devices",
      'type' => 'Collection',
      'totalItems' => items.size,
      'items' => items,
    }, content_type: 'application/activity+json'
  end
end
