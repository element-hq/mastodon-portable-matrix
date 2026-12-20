# frozen_string_literal: true

# The part of ActivityPub's client-to-server API that "Messaging Layer
# Security in ActivityPub" (swicg/activitypub-e2ee) needs, for hadron
# clients: an outbox the account's own client POSTs to, the `messages`
# collection (with `seekItem`) it reads, and its public `keyPackages` and
# devices. See PORTABLE.md.
class ActivityPub::PortableController < ActivityPub::BaseController
  include JsonLdHelper

  PAGE = 40

  # ponytail: the stock scopes, so the web client's own token will do; a
  # scope of its own once other apps hold tokens.
  before_action -> { doorkeeper_authorize! :write }, only: [:outbox]
  before_action -> { doorkeeper_authorize! :read }, only: [:messages, :seek]
  before_action :require_owner!, only: [:outbox, :messages, :seek]
  before_action :require_account_signature!, only: [:devices, :key_packages], if: :authorized_fetch_mode?

  # POST the actor's outbox: a Create of a Letter (to actors only), of a
  # Device or of a KeyPackage; Add, Remove and Delete of a KeyPackage.
  def outbox
    activity = JSON.parse(request.raw_post)
    object = activity['object']
    id = case activity['type']
         when 'Create'
           return head(422) unless object.is_a?(Hash) && object['content'].is_a?(String)
           return head(413) if object['content'].bytesize > PortableRecord::MAX_BODY

           create(activity, object)
         when 'Add'
           # A KeyPackage is listed from its Create on.
           object
         when 'Remove', 'Delete'
           @account.portable_records.where(kind: 'key_package', key: object.to_s.split('#').last).delete_all
           object
         end
    return head(422) if id.blank?

    response.headers['Location'] = id
    head 201
  rescue JSON::ParserError
    head 400
  end

  # GET the actor's `messages`: every Create of a Letter it has received,
  # latest first. Only the account reads it.
  def messages
    letters = @account.portable_letters
    base = "#{actor}/messages"
    return render_activity('id' => base, 'type' => 'OrderedCollection', 'totalItems' => letters.count, 'first' => "#{base}?page=true", 'seekItem' => "#{base}/seek") unless params[:page]

    page = if params[:min_id]
             letters.where(id: (params[:min_id].to_i + 1)..).order(:id).limit(PAGE).to_a.reverse
           else
             (params[:max_id] ? letters.where(id: ...params[:max_id].to_i) : letters).order(id: :desc).limit(PAGE).to_a
           end
    # ponytail: letters are kept for good (a device that has been away must
    # still find them); expire them by age when the table's size matters.
    doc = { 'id' => request.original_url, 'type' => 'OrderedCollectionPage', 'partOf' => base, 'orderedItems' => page.map { |l| JSON.parse(l.body) } }
    doc['prev'] = "#{base}?page=true&min_id=#{page.first.id}" if page.any?
    doc['next'] = "#{base}?page=true&max_id=#{page.last.id}" if page.size == PAGE
    render_activity(doc)
  end

  # GET the `seekItem` endpoint of `messages`: to the page that holds the
  # activity `item`, whose `prev` leads to what came after it.
  def seek
    letter = @account.portable_letters.find_by(uri: params[:item])
    return render(json: { type: 'about:blank', title: 'Not Found', status: 404 }, status: 404, content_type: 'application/problem+json') if letter.nil?

    redirect_to "#{actor}/messages?page=true&min_id=#{letter.id - 1}", status: 307, allow_other_host: true
  end

  # GET the collection the actor's `portableDevices` names.
  def devices
    collection('portable_devices', 'device') do |record|
      { 'id' => "#{actor}/portable_devices##{record.key}", 'type' => 'Device', 'deviceId' => record.key, 'attributedTo' => actor, 'mediaType' => 'application/json', 'content' => record.body }
    end
  end

  # GET the collection the actor's `keyPackages` names.
  def key_packages
    collection('key_packages', 'key_package') { |record| JSON.parse(record.body) }
  end

  private

  def actor
    @actor ||= ActivityPub::TagManager.instance.uri_for(@account)
  end

  def require_owner!
    head 403 unless current_account == @account
  end

  def render_activity(doc)
    render json: { '@context' => PortableLetter::CONTEXT }.merge(doc), content_type: 'application/activity+json'
  end

  def collection(name, kind, &)
    items = @account.portable_records.where(kind: kind).order(:id).map(&)
    render_activity('id' => "#{actor}/#{name}", 'type' => 'Collection', 'totalItems' => items.size, 'items' => items)
  end

  def create(activity, object)
    if equals_or_includes?(object['type'], 'Letter')
      create_letter(as_array(activity['to']).first(20), object)
    elsif equals_or_includes?(object['type'], 'Device') && object['deviceId'].is_a?(String)
      put_record('device', object['deviceId'], object['content'])
      "#{actor}/portable_devices##{object['deviceId']}"
    elsif equals_or_includes?(object['type'], 'KeyPackage')
      key = Digest::SHA256.hexdigest(object['content'])
      id = "#{actor}/key_packages##{key}"
      put_record('key_package', key, object.merge('id' => id, 'attributedTo' => actor, 'to' => 'as:Public').to_json)
      id
    end
  end

  # The server gives the activity and the object their ids, keeps a copy
  # for each recipient here and delivers to the inboxes of the others.
  def create_letter(to, object)
    id = "#{actor}/letters/#{SecureRandom.uuid}"
    letter = object.slice('type', 'summary', 'mediaType', 'content').merge('id' => id, 'attributedTo' => actor, 'to' => to)
    activity = { '@context' => PortableLetter::CONTEXT, 'id' => "#{id}/activity", 'type' => 'Create', 'actor' => actor, 'to' => to, 'object' => letter }
    json = activity.to_json
    recipients = to.filter_map { |uri| ActivityPub::TagManager.instance.uri_to_actor(uri) }
    recipients.select(&:local?).each { |recipient| PortableLetter.deliver!(recipient, @account.acct, json, activity['id']) }
    recipients.reject(&:local?).map(&:inbox_url).uniq.each { |inbox| ActivityPub::DeliveryWorker.perform_async(json, @account.id, inbox) }
    activity['id'] if recipients.any?
  end

  def put_record(kind, key, body)
    @account.portable_records.find_or_initialize_by(kind: kind, key: key).update!(body: body)
  end
end
