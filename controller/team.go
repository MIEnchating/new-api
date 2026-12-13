package controller

import (
	"errors"
	"net/http"
	"strconv"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

func teamResponse(c *gin.Context, data any, err error) {
	var message *common.Message
	switch {
	case err == nil:
		common.ApiSuccess(c, data)
	case errors.Is(err, model.ErrTeamAccess), errors.Is(err, gorm.ErrRecordNotFound):
		common.ApiErrorStatus(c, http.StatusForbidden, model.ErrTeamAccess)
	case errors.As(err, &message):
		common.ApiError(c, message)
	default:
		common.SysError(common.LogText("team operation failed: %T", err))
		common.ApiErrorT(c, "Operation failed")
	}
}

func teamParam(c *gin.Context, key string) (int, bool) {
	id, err := strconv.Atoi(c.Param(key))
	if err != nil || id <= 0 {
		common.ApiErrorT(c, "Invalid parameters")
		return 0, false
	}
	return id, true
}

func ListMyTeams(c *gin.Context) {
	teams, err := model.ListMyTeams(c.GetInt("id"))
	teamResponse(c, teams, err)
}

func GetTeam(c *gin.Context) {
	id, ok := teamParam(c, "id")
	if !ok {
		return
	}
	team, err := model.GetTeamDetails(id, c.GetInt("id"))
	teamResponse(c, team, err)
}

func CreateTeam(c *gin.Context) {
	var input struct {
		Name string `json:"name"`
	}
	if c.ShouldBindJSON(&input) != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	team, err := model.CreateTeam(c.GetInt("id"), input.Name)
	teamResponse(c, team, err)
}

func RenameTeam(c *gin.Context) {
	id, ok := teamParam(c, "id")
	if !ok {
		return
	}
	var input struct {
		Name string `json:"name"`
	}
	if c.ShouldBindJSON(&input) != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	teamResponse(c, nil, model.RenameTeam(id, c.GetInt("id"), input.Name))
}

func ManageTeam(c *gin.Context) {
	teamID, ok := teamParam(c, "id")
	if !ok {
		return
	}
	identity, ok := middleware.GetSessionAuthIdentity(c)
	if !ok {
		teamResponse(c, nil, model.ErrTeamAccess)
		return
	}
	var action model.TeamAction
	if c.Request.Method == http.MethodDelete {
		action.Action = "disband"
	} else if common.DecodeJsonBody(http.MaxBytesReader(c.Writer, c.Request.Body, 1024), &action) != nil || action.Action == "disband" {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	action.TeamID = teamID
	if !action.Valid() {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	audit := map[string]any{"team_id": teamID, "target_id": action.UserID, "success": false}
	defer recordUserSecurityAudit(c, identity.UserID, "team."+action.Action, audit)
	// Owners can immediately stop spending. Granting access, issuing a secret
	// or permanently disbanding the team requires fresh, operation-bound proof.
	if action.Action != "disable" {
		intent, err := common.Marshal(action)
		if err != nil {
			teamResponse(c, nil, err)
			return
		}
		if middleware.RequireSecurityProof(c, service.VerificationOperation{Scope: service.VerificationScopeTeamManage, Context: intent}) == nil {
			return
		}
	}
	result, err := model.ApplyTeamAction(identity, action)
	if err == nil {
		audit["success"] = true
		audit["target_id"] = result.UserID
	}
	teamResponse(c, result, err)
}
