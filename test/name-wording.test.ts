// モデルが取り違える言い方（「下の名前」「名字」など）には、問い合わせの文でだけ、意味を書き添える。
// 姓と名の欄が並ぶ12画面で、「下の名前」は7画面で姓を、「名字」は5画面で名を選んだ

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_GROUND, buildGroundingRequest } from '../src/ground.ts';
import { parseStep } from '../src/steps.ts';
import { C, snap } from './fakes.ts';

const form = snap([C({ id: 'e1', role: 'textbox', name: 'First Name' }), C({ id: 'e2', role: 'textbox', name: 'Last Name' })]);

/** モデルに渡す文のうち、手順の文が入るところ（画面の説明と、質問の2か所） */
function asked(text: string): string {
  const { request } = buildGroundingRequest(form, parseStep(text), DEFAULT_GROUND);
  const state = request.state!.split('これから行う操作: ')[1];
  assert.ok(request.questions.target.instructions!.startsWith(`操作「${state}」を行うために`), request.questions.target.instructions);
  return state;
}

test('「下の名前」「名字」「上の名前」に、姓か名かを書き添える', () => {
  assert.equal(asked('下の名前に「Taro」を入れる'), '下の名前（名、First Name）に「Taro」を入れる');
  assert.equal(asked('購入者の下の名前に「Taro」と入力'), '購入者の下の名前（名、First Name）に「Taro」と入力');
  assert.equal(asked('名字に「Yamada」を入れる'), '名字（姓、Last Name）に「Yamada」を入れる');
  assert.equal(asked('上の名前に「Yamada」を入れる'), '上の名前（姓、Last Name）に「Yamada」を入れる');
  assert.equal(asked('名字の順に並べ替える'), '名字（姓、Last Name）の順に並べ替える');
});

test('「」の中（画面の表記や、入れる値）は変えない', () => {
  for (const s of ['「下の名前」に「Taro」と入力', '「名字」に「Yamada」と入力', '備考に「名字は山田、下の名前は太郎」と入力']) assert.equal(asked(s), s);
});

test('位置を言う「下の名前」には書き添えない', () => {
  for (const s of ['以下の名前をクリック', '一番下の名前をクリック', '部下の名前に「Taro」と入力', '右上の名前をクリック', '写真の下の名前をクリック', '表の上の名前をクリック']) assert.equal(asked(s), s);
});

test('もう意味が書いてあれば、足さない', () => {
  for (const s of ['下の名前（First Name）に「Taro」と入力', '名字(姓)に「Yamada」と入力']) assert.equal(asked(s), s);
});

test('フリガナの欄は、名の欄と取り違えないように、「セイ」「メイ」を書き添える', () => {
  assert.equal(asked('下の名前のフリガナに「タロウ」と入力'), '下の名前のフリガナ（メイ）に「タロウ」と入力');
  assert.equal(asked('名のフリガナに「タロウ」と入力'), '名のフリガナ（メイ）に「タロウ」と入力');
  // 「名字」のままだと、書き添えても「姓（カナ）」の欄を外すことがあるので、「姓」と書く
  for (const w of ['名字', '苗字', '姓', '上の名前']) assert.equal(asked(`${w}のフリガナに「ヤマダ」と入力`), '姓のフリガナ（セイ）に「ヤマダ」と入力');
  assert.equal(asked('契約者の名字のカナに「ヤマダ」と入力'), '契約者の姓のカナ（セイ）に「ヤマダ」と入力');
  // 画面がひらがななら、手順もひらがなで書く
  assert.equal(asked('下の名前のふりがなに「たろう」と入力'), '下の名前のふりがな（めい）に「たろう」と入力');
  assert.equal(asked('姓の読み仮名に「ヤマダ」と入力'), '姓の読み仮名（セイ）に「ヤマダ」と入力');
});

test('姓か名かを言っていないフリガナと、もう書いてあるものには、足さない', () => {
  for (const s of ['氏名のフリガナに「ヤマダタロウ」と入力', 'お名前のフリガナに「ヤマダタロウ」と入力', '姓名のフリガナに「ヤマダタロウ」と入力', '会社名のフリガナに「カ）ミキワメ」と入力', '旧姓のフリガナに「サトウ」と入力', '名のフリガナ（メイ）に「タロウ」と入力', '「姓のフリガナ」に「ヤマダ」と入力']) assert.equal(asked(s), s);
});
