# frozen_string_literal: true

# What a hadron client needs of a server, for an account of this one: a
# place to publish its devices' keys, a mailbox other accounts' clients can
# write to, and private storage. See PORTABLE.md.
class Api::V1::PortableController < Api::BaseController
  include JsonLdHelper

  # ponytail: the stock scopes, so the web client's own token will do; a
  # scope of its own (as `crypto` was) once other apps hold tokens.
  before_action -> { doorkeeper_authorize! :read }, only: [:devices, :account_data, :letters]
  before_action -> { doorkeeper_authorize! :write }, only: [:put_device, :put_account_data, :send_letter]
  before_action :require_user!

  # GET /api/v1/portable/devices?acct=user@domain
  def devices
    account = ResolveAccountService.new.call(params.require(:acct))
    return render(json: []) if account.nil?

    render json: account.local? ? local_devices(account) : remote_devices(account)
  end

  # PUT /api/v1/portable/devices/:id
  def put_device
    put_record('device')
  end

  # GET /api/v1/portable/account_data/:id
  def account_data
    record = current_account.portable_records.find_by!(kind: 'account_data', key: params[:id])
    render json: { body: record.body }
  end

  # PUT /api/v1/portable/account_data/:id
  def put_account_data
    put_record('account_data')
  end

  # POST /api/v1/portable/letters
  def send_letter
    recipient = ResolveAccountService.new.call(params.require(:to))
    body = params.require(:body)
    return render(json: { error: 'No such account' }, status: 404) if recipient.nil?
    return render(json: { error: 'Too large' }, status: 413) if body.bytesize > PortableRecord::MAX_BODY

    if recipient.local?
      PortableLetter.deliver!(recipient, current_account.local_username_and_domain, body)
    else
      ActivityPub::DeliveryWorker.perform_async(create_activity(recipient, body).to_json, current_account.id, recipient.inbox_url)
    end

    render_empty
  end

  # GET /api/v1/portable/letters?since_id=
  #
  # Without `since_id`, only the newest: where a new device starts reading.
  def letters
    letters = current_account.portable_letters
    letters = if params[:since_id].present?
                letters.where(id: (params[:since_id].to_i + 1)..).order(:id).limit(200)
              else
                letters.order(id: :desc).limit(1)
              end
    # ponytail: letters are kept for good (a device that has been away must
    # still find them); expire them by age when the table's size matters.
    render json: letters.map { |l| { id: l.id.to_s, sender: l.sender, body: l.body } }
  end

  private

  def put_record(kind)
    record = current_account.portable_records.find_or_initialize_by(kind: kind, key: params[:id])
    record.update!(body: params.require(:body))
    render_empty
  end

  def local_devices(account)
    account.portable_records.where(kind: 'device').map { |r| { id: r.key, body: r.body } }
  end

  # Another server's account: its actor names the collection.
  def remote_devices(account)
    actor = fetch_resource(account.uri, allow_redirects: true)
    collection = actor && actor['portableDevices'].is_a?(String) && fetch_resource(actor['portableDevices'], allow_redirects: true)
    return [] unless collection

    as_array(collection['items']).filter_map do |item|
      { id: item['deviceId'], body: item['content'] } if item.is_a?(Hash) && item['deviceId'].is_a?(String) && item['content'].is_a?(String)
    end
  end

  def create_activity(recipient, body)
    actor = ActivityPub::TagManager.instance.uri_for(current_account)
    id = "#{actor}#letters/#{SecureRandom.uuid}"
    {
      '@context' => PortableLetter::CONTEXT,
      'id' => "#{id}/activity",
      'type' => 'Create',
      'actor' => actor,
      'to' => [recipient.uri],
      'object' => {
        'id' => id,
        'type' => 'Letter',
        'attributedTo' => actor,
        'to' => [recipient.uri],
        'mediaType' => 'application/json',
        'content' => body,
      },
    }
  end
end
