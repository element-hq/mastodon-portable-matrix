# frozen_string_literal: true

# Hadron (Matrix rooms held by clients) carried by this server: see
# PORTABLE.md.
class CreatePortableRecords < ActiveRecord::Migration[8.0]
  def change
    create_table :portable_records do |t|
      t.bigint :account_id, null: false
      t.string :kind, null: false
      t.string :key, null: false
      t.text :body, null: false
      t.timestamps
      t.index [:account_id, :kind, :key], unique: true
    end

    create_table :portable_letters do |t|
      t.bigint :account_id, null: false, index: true
      t.string :sender, null: false
      t.string :uri, null: false
      t.text :body, null: false
      t.datetime :created_at, null: false
      t.index [:account_id, :uri]
    end
  end
end
