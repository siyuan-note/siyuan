// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package api

import (
	"bytes"
	"encoding/json"
	"math"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	flashcardv2 "github.com/siyuan-note/siyuan/kernel/flashcard"
	"github.com/siyuan-note/siyuan/kernel/model"
)

// compareFlashcardRequest 验证类型契约保留业务结构体绑定的输入语义及原始 JSON 精度。
func compareFlashcardRequest[Request, Data, Legacy any](t *testing.T, endpoint apicontract.Endpoint[Request, Data], bodies []string) {
	t.Helper()
	for _, body := range append(bodies, `{}`, `null`, `{"unknown":true}`, ``, `{`, `[]`) {
		var legacy Legacy
		oldErr := json.NewDecoder(strings.NewReader(body)).Decode(&legacy)
		request, err := endpoint.Decode(strings.NewReader(body))
		if (oldErr != nil) != (err != nil) {
			t.Fatalf("%s input compatibility changed for %s: %v != %v", endpoint.Definition().Path, body, oldErr, err)
		}
		if err != nil {
			continue
		}
		converted, err := convertFlashcardPayload[Legacy](request)
		if err != nil || !reflect.DeepEqual(legacy, converted) {
			t.Fatalf("%s input changed for %s: %#v != %#v (%v)", endpoint.Definition().Path, body, legacy, converted, err)
		}
	}
}

func TestAPIContractFlashcardReferenceInspection(t *testing.T) {
	for _, body := range []string{"", "{}", `{"referencesOnly":false}`, `{"referencesOnly":null}`, `{"referencesOnly":true}`} {
		input, err := apicontract.InspectInvalidFlashcardSources.Decode(strings.NewReader(body))
		if err != nil || input.ReferencesOnly != (body == `{"referencesOnly":true}`) {
			t.Fatalf("inspectInvalidSources(%s): %+v %v", body, input, err)
		}
	}
}

func TestAPIContractFlashcardStatisticsOptions(t *testing.T) {
	for _, body := range []string{`{}`, `{"timeZone":null,"compactDurability":null}`, `{"timeZone":"America/New_York","compactDurability":true}`} {
		input, err := apicontract.GetFlashcardStatistics.Decode(strings.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		request, err := convertFlashcardPayload[flashcardv2.StatisticsRequest](input)
		enabled := strings.Contains(body, "America/New_York")
		if err != nil || request.CompactDurability != enabled || (request.TimeZone == "America/New_York") != enabled {
			t.Fatalf("unexpected statistics request: %+v, %v", request, err)
		}
	}
}

func TestAPIContractFlashcardMigratedRequestCompatibility(t *testing.T) {
	request, err := apicontract.QueryFlashcards.Decode(strings.NewReader(
		`{"options":{"sortBy":"interval","sortDescending":true,"limit":20,"offset":40}}`))
	if err != nil || request.Options.SortBy != "interval" || !request.Options.SortDescending {
		t.Fatalf("card search lost its sort options: %+v (%v)", request, err)
	}
	for _, ids := range []string{`null`, `[]`, `["second","first"]`} {
		request, err := apicontract.QueryFlashcards.Decode(strings.NewReader(`{"options":{"orderedCardIDs":` + ids + `}}`))
		var want []string
		if decodeErr := json.Unmarshal([]byte(ids), &want); decodeErr != nil {
			t.Fatal(decodeErr)
		}
		if err != nil || !reflect.DeepEqual(request.Options.OrderedCardIDs, want) {
			t.Fatalf("query changed the ordered card IDs: %+v (%v)", request, err)
		}
	}
	compareFlashcardRequest[apicontract.FlashcardV2PreviewFlashcardReviewSetRequest, apicontract.FlashcardV2ReviewSetCardPage, previewFlashcardReviewSetRequest](t,
		apicontract.PreviewFlashcardReviewSet, []string{
			`{"options":{"orderedCardIDs":null}}`, `{"options":{"orderedCardIDs":[]}}`,
			`{"options":{"orderedCardIDs":["second","first"]}}`,
		})
	compareFlashcardRequest[apicontract.FlashcardV2BasicSourceRequest, apicontract.FlashcardV2BasicSourceResult, flashcardv2.BasicSourceRequest](t,
		apicontract.CreateBasicFlashcardSource, []string{`{"OperationID":"op","BlockIDs":["block"],"createdAt":1,"bidirectional":null}`, `{"createdAt":1.5}`})
	compareFlashcardRequest[apicontract.FlashcardV2AdvancedSourceRequest, apicontract.FlashcardV2AdvancedSourceResult, flashcardv2.AdvancedSourceRequest](t,
		apicontract.CreateAdvancedFlashcardSource, []string{
			`{"mode":"cloze","blockIDs":["title","answer"],"contextBlockIDs":["title"],"clozeGroups":[{"id":"g","blockIDs":["answer"]}]}`,
			`{"contextBlockIDs":null}`, `{"contextBlockIDs":[false]}`,
			`{"mode":"choice","distractorQuery":{"version":1,"root":{"operator":"predicate","value":9007199254740993}}}`,
			`{"mode":"imageOcclusion","imageConfig":{"groups":[{"id":"a","shapeIDs":["shape","other"],"stepOrder":["other","shape"],"visibleRegion":{"x":0.1,"y":0.2,"width":0.5,"height":0.4}}]}}`,
			`{"mode":"imageOcclusion","imageConfig":{"shapes":[{"id":"shape","answer":"Cerebellum","explanationBlockID":"20261128123000-abcdefg"}]}}`,
		})
	compareFlashcardRequest[apicontract.FlashcardV2AdvancedSourceUpdateRequest, apicontract.FlashcardV2AdvancedSourceResult, flashcardv2.AdvancedSourceUpdateRequest](t,
		apicontract.UpdateAdvancedFlashcardSource, []string{
			`{"mode":"cloze","blockIDs":["title","answer"],"contextBlockIDs":["title"],"clozeGroups":[{"id":"g","blockIDs":["answer"]}]}`,
			`{"contextBlockIDs":null}`, `{"contextBlockIDs":"title"}`,
		})
	compareFlashcardRequest[apicontract.FlashcardV2MutateFlashcardEntitiesRequest, apicontract.FlashcardV2EntityMutationResult, mutateFlashcardEntitiesRequest](t,
		apicontract.MutateFlashcardEntities, []string{`{"operationID":"op","mutations":[{"entityType":"source","payload":{"n":9007199254740993}},{"payload":null},{}]}`})
	compareFlashcardRequest[apicontract.FlashcardV2ReviewRequest, apicontract.FlashcardV2ReviewResult, flashcardv2.ReviewRequest](t,
		apicontract.ReviewFlashcard, []string{`{"cardID":"card","answerResult":{"n":9007199254740993}}`, `{"answerResult":null}`, `{"rating":42}`})
	compareFlashcardRequest[apicontract.FlashcardV2StudyQueueRequest, apicontract.FlashcardV2StudyQueueResult, flashcardv2.StudyQueueRequest](t,
		apicontract.StartFlashcardSession, []string{`{"ReviewSetID":"set","newLimit":0,"query":null}`, `{"now":null,"includeSuspended":null}`,
			`{"reviewMode":"normal","normalOrder":"difficulty"}`, `{"normalOrder":null}`, `{"normalOrder":false}`,
			`{"reviewMode":"reinforcement","reinforcementOrder":"lapses"}`})
	compareFlashcardRequest[apicontract.FlashcardV2GetFlashcardSessionQueueRequest, apicontract.FlashcardV2QueueData, getFlashcardSessionQueueRequest](t,
		apicontract.GetFlashcardSessionQueue, []string{`{"sessionID":"session","now":123,"reviewDayStart":1,"reviewDayEnd":2}`})
	compareFlashcardRequest[apicontract.FlashcardV2ListFlashcardConflictsRequest, []apicontract.FlashcardV2EntityConflictGroup, listFlashcardConflictsRequest](t,
		apicontract.ListFlashcardConflicts, []string{
			`{"limit":1000}`, `{"limit":1,"reviewSetID":null}`, `{"limit":1,"reviewSetID":""}`,
			`{"limit":1,"reviewSetID":"deck"}`, `{"limit":1,"reviewSetID":false}`,
		})
	for _, entry := range []struct {
		body string
		want int
	}{{`{}`, 50}, {`null`, 50}, {`{"limit":null}`, 50}, {`{"limit":0}`, 0}, {`{"LIMIT":25}`, 25}} {
		request, err := apicontract.GetFlashcardSourceHistory.Decode(strings.NewReader(entry.body))
		if err != nil || request.Limit != entry.want {
			t.Fatalf("history default changed: %s: %+v (%v)", entry.body, request, err)
		}
	}
}

func TestAPIContractFlashcardQueryTotal(t *testing.T) {
	request, err := apicontract.QueryFlashcards.Decode(strings.NewReader(
		`{"options":{"groupBySource":true,"includeTotal":true}}`))
	if err != nil || !request.Options.GroupBySource || !request.Options.IncludeTotal {
		t.Fatalf("query total option was lost: %+v (%v)", request, err)
	}
	total := 0
	engine := gin.New()
	engine.POST("/api/flashcard/queryCards", contractHandler(apicontract.QueryFlashcards,
		func(_ *gin.Context, request apicontract.QueryFlashcardsRequest) apicontract.Response[apicontract.QueryFlashcardsData] {
			data := apicontract.QueryFlashcardsData{Cards: []apicontract.FlashcardSearchResult{}}
			if request.Options.IncludeTotal {
				data.Total = &total
			}
			return apicontract.Success(data)
		}))
	for _, input := range []string{`{}`, `{"options":{"includeTotal":true}}`} {
		response := httptest.NewRecorder()
		engine.ServeHTTP(response, httptest.NewRequest("POST", "/api/flashcard/queryCards", strings.NewReader(input)))
		requireAPIContract(t, "POST", "/api/flashcard/queryCards", response)
		if strings.Contains(response.Body.String(), `"total":0`) != (input != "{}") {
			t.Fatalf("unexpected response for %s: %s", input, response.Body.String())
		}
	}
}

func compareFlashcardResponse[Data, Legacy any](t *testing.T, path string, legacy Legacy) {
	t.Helper()
	actual, err := json.Marshal(flashcardPayloadResponse[Data](legacy))
	if err != nil {
		t.Fatal(err)
	}
	expected, err := json.Marshal(apicontract.Success(legacy))
	if err != nil {
		t.Fatal(err)
	}
	// JSON 对象的字段顺序不属于契约；保留数字的原始精度和数组顺序。
	decode := func(payload []byte) any {
		decoder := json.NewDecoder(bytes.NewReader(payload))
		decoder.UseNumber()
		var value any
		if err := decoder.Decode(&value); err != nil {
			t.Fatalf("%s response is not JSON: %v", path, err)
		}
		return value
	}
	if !reflect.DeepEqual(decode(actual), decode(expected)) {
		t.Fatalf("%s response changed: %s != %s", path, actual, expected)
	}
	bundle, err := apicontract.BuildBundle()
	if err != nil {
		t.Fatal(err)
	}
	if err = bundle.ValidateResponse(http.MethodPost, path, actual); err != nil {
		t.Fatalf("%s response violates its contract: %v", path, err)
	}
}

func TestAPIContractFlashcardMigratedResponseCompatibility(t *testing.T) {
	compareFlashcardResponse[apicontract.FlashcardV2InvalidSourcesReport](t, "/api/flashcard/inspectInvalidSources",
		flashcardv2.InvalidSourcesReport{Sources: []flashcardv2.InvalidSource{}})
	compareFlashcardResponse[apicontract.FlashcardV2InvalidSourcesReport](t, "/api/flashcard/inspectInvalidSources",
		flashcardv2.InvalidSourcesReport{Sources: []flashcardv2.InvalidSource{}, ReferenceIssues: []flashcardv2.CardReferenceIssue{
			{SourceID: "source", Reason: "missingTemplate", CardIDs: []string{"card"}},
			{SourceID: "empty", Reason: "missingPrimaryRef", CardIDs: []string{}},
			{SourceID: "pending", Reason: "missingReviewState", CardIDs: []string{"pending-card"}},
		}})
	cardTotal := 3
	compareFlashcardResponse[apicontract.FlashcardV2ReviewSetCardPage](t, "/api/flashcard/previewReviewSet",
		flashcardv2.ReviewSetCardPage{CardIDs: []string{"one", "two"}, Total: 2, CardTotal: &cardTotal})
	compareFlashcardResponse[apicontract.FlashcardV2ReviewSetCardPage](t, "/api/flashcard/previewReviewSet",
		flashcardv2.ReviewSetCardPage{CardIDs: []string{"card"}, Total: 1, Cards: []flashcardv2.CardSearchResult{
			{Card: flashcardv2.Card{ID: "card", GenerationStatus: flashcardv2.GenerationActive}, ReviewSetIDs: []string{"one", "two"}},
		}})
	compareFlashcardResponse[apicontract.FlashcardV2EntityRevision](t, "/api/flashcard/restoreSourceHistory",
		flashcardv2.EntityRevision{Payload: json.RawMessage(`{"n":9007199254740993}`)})
	compareFlashcardResponse[apicontract.FlashcardV2ReviewResult](t, "/api/flashcard/reviewCard", flashcardv2.ReviewResult{})
	compareFlashcardResponse[apicontract.FlashcardV2StatisticsResult](t, "/api/flashcard/getStatistics", flashcardv2.StatisticsResult{})
	for _, summaries := range []map[string]flashcardv2.ReviewSetSummary{{}, {"healthy": {ReviewSetID: "healthy"}}} {
		compareFlashcardResponse[apicontract.FlashcardV2SummariesData](t, "/api/flashcard/summarizeReviewSets", struct {
			Summaries map[string]flashcardv2.ReviewSetSummary `json:"summaries"`
		}{summaries})
	}
	point := flashcardv2.StatisticsDistributionPoint{Min: 1, Max: math.Inf(1), Count: 2}
	converted, err := convertFlashcardPayload[apicontract.FlashcardV2StatisticsDistributionPoint](point)
	if err != nil || converted.Max != nil || converted.Min != 1 || converted.Count != 2 {
		t.Fatalf("open distribution interval changed: %+v (%v)", converted, err)
	}
	for _, data := range []apicontract.FlashcardV2SourceHistoryData{
		{}, {Versions: []apicontract.FlashcardV2EntityRevision{}},
		{Version: &apicontract.FlashcardV2SourceHistoryVersion{}},
	} {
		payload, err := json.Marshal(apicontract.Success(data))
		if err != nil {
			t.Fatal(err)
		}
		bundle, err := apicontract.BuildBundle()
		if err != nil {
			t.Fatal(err)
		}
		if err = bundle.ValidateResponse("POST", "/api/flashcard/getSourceHistory", payload); err != nil {
			t.Fatalf("history response variant failed: %s (%v)", payload, err)
		}
	}
	compareFlashcardResponse[apicontract.FlashcardV2SourceHistoryVersion](t, "/api/flashcard/getSourceHistory", model.FlashcardV2SourceHistoryVersion{})
}

func TestAPIContractFlashcardPurgeSource(t *testing.T) {
	compareFlashcardRequest[apicontract.FlashcardV2SourceLifecycleRequest, apicontract.FlashcardV2SourceLifecycleResult, flashcardv2.SourceLifecycleRequest](
		t, apicontract.ManageFlashcardSourceLifecycle, []string{
			`{"sourceID":"source","action":"delete","operationID":"delete","changedAt":1}`,
			`{"sourceID":"source","action":"previewPurge"}`,
			`{"sourceID":"source","action":"previewPurgeActive"}`,
			`{"sourceID":"source","action":"previewPurgeOrphanedAnki"}`,
			`{"sourceID":"source","action":"purgeOrphanedAnki","expectedRevision":"rev","purgeToken":"token","operationID":"op","changedAt":2}`,
			`{"sourceID":"source","action":"purgeActive","expectedRevision":"rev","purgeToken":"token","operationID":"op","changedAt":2}`,
			`{"sourceID":"source","action":"purge","expectedRevision":"rev","purgeToken":"token","operationID":"op","changedAt":2}`,
			`{"purgeToken":false}`,
		})
	for _, preview := range []*flashcardv2.SourcePurgePreview{nil, {Token: "token", CardCount: 2, ReviewCount: 5}} {
		compareFlashcardResponse[apicontract.FlashcardV2SourceLifecycleResult](t, "/api/flashcard/manageSourceLifecycle",
			flashcardv2.SourceLifecycleResult{PurgePreview: preview, SourceRevision: flashcardv2.EntityRevision{
				EntityType: flashcardv2.EntityCardSource, EntityID: "source", RevisionID: "rev", Payload: json.RawMessage(`{}`)}})
	}
}

func TestAPIContractFlashcardSourceBatch(t *testing.T) {
	compareFlashcardRequest[apicontract.FlashcardV2SourceBatchRequest, apicontract.FlashcardV2SourceBatchResult, flashcardv2.SourceBatchRequest](t, apicontract.ManageFlashcardSources, []string{
		`{"sourceIDs":["a","b"],"action":"previewDelete"}`, `{"sourceIDs":["a","b"],"action":"purge","token":"t","changedAt":1}`, `{"sourceIDs":[false]}`,
	})
	for _, preview := range []*flashcardv2.SourcePurgePreview{nil, {Token: "t", CardCount: 3, ReviewCount: 4}} {
		compareFlashcardResponse[apicontract.FlashcardV2SourceBatchResult](t, "/api/flashcard/manageSources", flashcardv2.SourceBatchResult{SourceCount: 2, Preview: preview})
	}
}

func TestAPIContractFlashcardTagDeletionResponses(t *testing.T) {
	compareFlashcardResponse[apicontract.FlashcardV2TagDeletionPreview](t, "/api/flashcard/previewTagDeletion",
		flashcardv2.TagDeletionPreview{Token: "token", CardCount: 3, SourceCount: 2,
			ReviewSets: []flashcardv2.TagDeletionReviewSet{{ID: "dynamic", Name: "Dynamic Deck"}}})
	compareFlashcardResponse[apicontract.FlashcardV2TagDeletionPreview](t, "/api/flashcard/previewTagDeletion",
		flashcardv2.TagDeletionPreview{Token: "token", ReviewSets: []flashcardv2.TagDeletionReviewSet{}})
	compareFlashcardResponse[apicontract.Null](t, "/api/flashcard/deleteTag", apicontract.Null{})
}

func TestAPIContractFlashcardSessionQueueUndoAvailability(t *testing.T) {
	card := flashcardv2.Card{ID: "card", GenerationStatus: flashcardv2.GenerationActive}
	queue := struct {
		Cards []flashcardv2.SessionQueueCard `json:"cards"`
	}{Cards: []flashcardv2.SessionQueueCard{
		{SessionCard: flashcardv2.SessionCard{Status: "reviewed"}, Card: card, UndoBlocked: true},
		{SessionCard: flashcardv2.SessionCard{Status: "reviewed"}, Card: card},
	}}
	compareFlashcardResponse[apicontract.FlashcardV2QueueData](t, "/api/flashcard/getSessionQueue", queue)
}

func TestAPIContractFlashcardPresetMetadataAndDailyLimit(t *testing.T) {
	for _, page := range []flashcardv2.EntityPage{
		{Entities: []flashcardv2.EntityRevision{}},
		{Entities: []flashcardv2.EntityRevision{}, DefaultPresetID: flashcardv2.LegacyPresetID(), DefaultPresetWeights: make([]float64, 19)},
	} {
		compareFlashcardResponse[apicontract.FlashcardV2EntityPage](t, "/api/flashcard/listEntities", page)
	}
	for _, result := range []flashcardv2.StudyQueueResult{
		{SessionCards: []flashcardv2.SessionCard{}},
		{SessionCards: []flashcardv2.SessionCard{}, PresetDailyLimited: true},
		{SessionCards: []flashcardv2.SessionCard{}, ConflictBlocked: true},
		{SessionCards: []flashcardv2.SessionCard{{CardID: "card", Status: "queued"}}, MigrationLimitConflict: true},
	} {
		compareFlashcardResponse[apicontract.FlashcardV2StudyQueueResult](t, "/api/flashcard/startSession", result)
	}
}

func TestAPIContractFlashcardMigratedMalformedRequestsAndUploadLimit(t *testing.T) {
	for _, entry := range []struct {
		path    string
		handler gin.HandlerFunc
	}{{"createBasicSource", createBasicFlashcardSource}, {"createAdvancedSource", createAdvancedFlashcardSource},
		{"mutateEntities", mutateFlashcardEntities}, {"startSession", startFlashcardSession},
		{"reviewCard", reviewFlashcard}, {"getSourceHistory", getFlashcardSourceHistory},
		{"deleteInvalidSources", deleteInvalidFlashcardSources}} {
		path := "/api/flashcard/" + entry.path
		engine := gin.New()
		engine.POST(path, entry.handler)
		recorder := httptest.NewRecorder()
		engine.ServeHTTP(recorder, httptest.NewRequest("POST", path, strings.NewReader(`{`)))
		requireAPIContract(t, "POST", path, recorder)
		if !strings.Contains(recorder.Body.String(), `invalid flashcard request: unexpected EOF`) {
			t.Fatalf("malformed request behavior changed: %s", recorder.Body.String())
		}
	}
	engine := gin.New()
	path := "/api/flashcard/importAnkiPackage"
	engine.POST(path, importAnkiFlashcardPackage)
	request := httptest.NewRequest("POST", path, http.NoBody)
	request.ContentLength = flashcardv2.MaxAnkiPackageArchiveSize + maxAnkiMultipartOverhead + 1
	recorder := httptest.NewRecorder()
	engine.ServeHTTP(recorder, request)
	requireAPIContract(t, "POST", path, recorder)
	if !strings.Contains(recorder.Body.String(), "Anki package upload exceeds its size limit") {
		t.Fatalf("upload limit must precede multipart parsing: %s", recorder.Body.String())
	}
}
