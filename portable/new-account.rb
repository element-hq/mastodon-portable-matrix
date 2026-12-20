# frozen_string_literal: true

# A confirmed account with a token, for the rig: prints
# {"acct":…,"token":…,"password":…}. Run by new-account.sh.
name = ENV['NAME'].presence || "u#{SecureRandom.hex(4)}"
# An account that exists (the bridge's, say) gets another token.
account = Account.find_local(name) || Account.create!(username: name)
password = 'portable-rig-pw'
user = account.user || User.new(email: "#{name}@example.com", password: password, account: account, agreement: true, approved: true, confirmed_at: Time.now.utc, bypass_registration_checks: true)
user.save!(validate: false)
user.update_columns(approved: true)
app = Doorkeeper::Application.find_or_create_by!(name: 'portable rig', redirect_uri: 'urn:ietf:wg:oauth:2.0:oob', scopes: 'read write')
token = Doorkeeper::AccessToken.create!(application: app, resource_owner_id: user.id, scopes: 'read write')
puts({ 'acct' => account.local_username_and_domain, 'token' => token.token, 'password' => password }.to_json)
