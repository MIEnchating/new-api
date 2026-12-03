package model

import (
	"net/mail"
	"strings"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

const MaxInvoiceTemplates = 20

var (
	ErrInvoiceTemplateInput    = common.NewMessage("Invalid invoice template details")
	ErrInvoiceTemplateNotFound = common.NewMessage("Invoice template not found")
)

type InvoiceTemplateInput struct {
	Name           string `json:"name" gorm:"type:varchar(80)"`
	TitleType      string `json:"title_type" gorm:"type:varchar(16)"`
	Title          string `json:"title" gorm:"type:varchar(200)"`
	TaxId          string `json:"tax_id" gorm:"type:varchar(32)"`
	Email          string `json:"email" gorm:"type:varchar(254)"`
	InvoiceAddress string `json:"invoice_address" gorm:"type:varchar(300)"`
	InvoicePhone   string `json:"invoice_phone" gorm:"type:varchar(50)"`
	BankName       string `json:"bank_name" gorm:"type:varchar(100)"`
	BankAccount    string `json:"bank_account" gorm:"type:varchar(64)"`
	IsDefault      bool   `json:"is_default"`
}

type InvoiceTemplate struct {
	Id     int `json:"id"`
	UserId int `json:"-" gorm:"index;not null"`
	InvoiceTemplateInput
}

func GetInvoiceTemplates(userId int) ([]InvoiceTemplate, error) {
	if userId <= 0 {
		return nil, ErrInvoiceTemplateNotFound
	}
	templates := make([]InvoiceTemplate, 0)
	err := DB.Where("user_id = ?", userId).Order("id ASC").Find(&templates).Error
	return templates, err
}

func SaveInvoiceTemplate(userId, id int, input InvoiceTemplateInput) (*InvoiceTemplate, error) {
	input.Name = strings.TrimSpace(input.Name)
	input.Title = strings.TrimSpace(input.Title)
	input.TaxId = strings.TrimSpace(input.TaxId)
	input.Email = strings.TrimSpace(input.Email)
	input.InvoiceAddress = strings.TrimSpace(input.InvoiceAddress)
	input.InvoicePhone = strings.TrimSpace(input.InvoicePhone)
	input.BankName = strings.TrimSpace(input.BankName)
	input.BankAccount = strings.TrimSpace(input.BankAccount)
	address, err := mail.ParseAddress(input.Email)
	if userId <= 0 || id < 0 || input.Name == "" || utf8.RuneCountInString(input.Name) > 80 || input.TitleType != "company" || input.Title == "" || utf8.RuneCountInString(input.Title) > 200 || input.TaxId == "" || len(input.TaxId) > 32 || err != nil || address.Address != input.Email || len(input.Email) > 254 || utf8.RuneCountInString(input.InvoiceAddress) > 300 || utf8.RuneCountInString(input.InvoicePhone) > 50 || utf8.RuneCountInString(input.BankName) > 100 || utf8.RuneCountInString(input.BankAccount) > 64 {
		return nil, ErrInvoiceTemplateInput
	}
	template := &InvoiceTemplate{UserId: userId, InvoiceTemplateInput: input}
	err = DB.Transaction(func(tx *gorm.DB) error {
		// Serialize template changes for one owner, including their default choice.
		var owner User
		if err := lockForUpdate(tx).Select("id").First(&owner, userId).Error; err != nil {
			return err
		}
		if id > 0 {
			var previous InvoiceTemplate
			if err := tx.Where("id = ? AND user_id = ?", id, userId).First(&previous).Error; err != nil {
				if err == gorm.ErrRecordNotFound {
					return ErrInvoiceTemplateNotFound
				}
				return err
			}
			template.Id = previous.Id
			// A default remains selected until another template replaces it.
			template.IsDefault = input.IsDefault || previous.IsDefault
		} else {
			var count int64
			if err := tx.Model(&InvoiceTemplate{}).Where("user_id = ?", userId).Count(&count).Error; err != nil {
				return err
			}
			if count >= MaxInvoiceTemplates {
				return common.NewMessage("You can save up to 20 invoice templates")
			}
			template.IsDefault = input.IsDefault || count == 0
		}
		if template.IsDefault {
			if err := tx.Model(&InvoiceTemplate{}).Where("user_id = ?", userId).Update("is_default", false).Error; err != nil {
				return err
			}
		}
		return tx.Save(template).Error
	})
	return template, err
}

func DeleteInvoiceTemplate(userId, id int) error {
	if userId <= 0 || id <= 0 {
		return ErrInvoiceTemplateNotFound
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		var owner User
		if err := lockForUpdate(tx).Select("id").First(&owner, userId).Error; err != nil {
			return err
		}
		var template InvoiceTemplate
		if err := tx.Where("id = ? AND user_id = ?", id, userId).First(&template).Error; err != nil {
			if err == gorm.ErrRecordNotFound {
				return ErrInvoiceTemplateNotFound
			}
			return err
		}
		if err := tx.Delete(&template).Error; err != nil {
			return err
		}
		if !template.IsDefault {
			return nil
		}
		var next InvoiceTemplate
		err := tx.Where("user_id = ?", userId).Order("id ASC").First(&next).Error
		if err == gorm.ErrRecordNotFound {
			return nil
		}
		if err != nil {
			return err
		}
		return tx.Model(&next).Update("is_default", true).Error
	})
}
