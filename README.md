# 生命適応科学研究室

埼玉大学 生命適応科学研究室の公式サイトです。Astroで作成しています。

[公開サイト](https://d-takahashi-lab.github.io/)

ローカルでの確認（Node.js 22.23.4以上。デプロイでは24を使用）

```sh
npm ci
npm run dev
```

## ライセンス

このリポジトリには、適用されるライセンスの異なるものが含まれています。

- `vendor/primer3/`（Primer3 2.6.1 のソース、無改変）、`src/lib/primer3/`（それをWebAssemblyに変換した生成物）、および研究用ツールのコード（`src/lib/tdna.js`、`src/lib/qpcr.js`、`src/lib/cellfree*.js`、`src/lib/sequence.js`、`src/lib/tm.js`、`src/lib/primer3.js`、`src/lib/tiff.js`、`src/components/tools/`、`tests/`）は、**GNU General Public License バージョン2**（[LICENSE](LICENSE)）で利用できます。Primer3はGPLv2で公開されており、それを組み込んだ部分を同じ条件で提供するためです。
- 上記以外のサイトの内容（本文、写真、動画、図、デザイン）は、埼玉大学 生命適応科学研究室が権利を有します。転載・再利用をご希望の場合はご連絡ください。
- サイトが表示する配列や注釈のデータは、このリポジトリには含まれません。利用者のブラウザが Ensembl（EMBL-EBI）の公開サーバーから直接取得します。
