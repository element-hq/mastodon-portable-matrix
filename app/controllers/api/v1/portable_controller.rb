# frozen_string_literal: true

# What a hadron client needs of its server beyond the ActivityPub API
# (ActivityPub::PortableController): private storage, and a way to read
# other servers' actors and collections. See PORTABLE.md.
class Api::V1::PortableController < Api::BaseController
  include JsonLdHelper

  before_action -> { doorkeeper_authorize! :read }, only: [:account_data, :proxy]
  before_action -> { doorkeeper_authorize! :write }, only: [:put_account_data]
  before_action :require_user!

  # GET /api/v1/portable/account_data/:id
  def account_data
    record = current_account.portable_records.find_by!(kind: 'account_data', key: params[:id])
    render json: { body: record.body }
  end

  # PUT /api/v1/portable/account_data/:id
  def put_account_data
    current_account.portable_records.find_or_initialize_by(kind: 'account_data', key: params[:id]).update!(body: params.require(:body))
    render_empty
  end

  # POST /api/v1/portable/proxy, the actor's `endpoints.proxyUrl`: the
  # ActivityStreams object `id`, fetched as the account.
  def proxy
    object = fetch_resource_without_id_validation(params.require(:id), on_behalf_of: current_account)
    return render(json: { error: 'Not found' }, status: 404) unless object.is_a?(Hash)

    render json: object, content_type: 'application/activity+json'
  end
end
