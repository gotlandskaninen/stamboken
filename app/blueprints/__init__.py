"""
Flask Blueprint registration.

See ADR-0007 for blueprint conventions and migration plan.
"""

from .admin import admin_bp
from .annonser import annonser_bp
from .arsrapport import arsrapport_bp
from .audit import audit_bp
from .avelsrad_v2 import avelsrad_v2_bp
from .blanketter import blanketter_bp
from .bought_rabbits import bought_rabbits_bp
from .breeding import breeding_bp
from .breeding_v2 import breeding_v2_bp
from .bunny_v2 import bunny_v2_bp
from .buyer_link import buyer_link_bp
from .certificates import certificates_bp
from .code_login import code_login_bp
from .fargatlas_v2 import fargatlas_v2_bp
from .gamla_kaniner import gamla_kaniner_bp
from .genetics import genetics_bp
from .herd_tracking import herd_tracking_bp
from .inbox import inbox_bp
from .inbox_gmail import inbox_gmail_bp
from .individual_v2_create import individual_v2_create_bp
from .individuals import individuals_bp
from .login_account import login_account_bp
from .mail import mail_bp
from .member_applications import member_applications_bp
from .members import members_bp
from .memberships import memberships_bp
from .pedigree import pedigree_bp
from .rabbit_photos import rabbit_photos_bp
from .rapport_link import rapport_link_bp
from .registration_undo_v2 import registration_undo_v2_bp
from .sale_request import sale_request_bp
from .testbreed_v2 import testbreed_v2_bp
from .tokens import tokens_bp
from .tyck_till import tyck_till_bp
from .uploads import uploads_bp


def register_blueprints(app):
    """Register all domain blueprints with the Flask app."""
    app.register_blueprint(admin_bp)
    app.register_blueprint(annonser_bp)
    app.register_blueprint(arsrapport_bp)
    app.register_blueprint(audit_bp)
    app.register_blueprint(blanketter_bp)
    app.register_blueprint(bought_rabbits_bp)
    app.register_blueprint(gamla_kaniner_bp)
    app.register_blueprint(breeding_bp)
    app.register_blueprint(breeding_v2_bp)
    app.register_blueprint(bunny_v2_bp)
    app.register_blueprint(buyer_link_bp)
    app.register_blueprint(certificates_bp)
    app.register_blueprint(code_login_bp)
    app.register_blueprint(fargatlas_v2_bp)
    app.register_blueprint(avelsrad_v2_bp)
    app.register_blueprint(genetics_bp)
    app.register_blueprint(herd_tracking_bp)
    app.register_blueprint(inbox_bp)
    app.register_blueprint(inbox_gmail_bp)
    app.register_blueprint(individual_v2_create_bp)
    app.register_blueprint(individuals_bp)
    app.register_blueprint(login_account_bp)
    app.register_blueprint(mail_bp)
    app.register_blueprint(member_applications_bp)
    app.register_blueprint(members_bp)
    app.register_blueprint(memberships_bp)
    app.register_blueprint(pedigree_bp)
    app.register_blueprint(rabbit_photos_bp)
    app.register_blueprint(rapport_link_bp)
    app.register_blueprint(registration_undo_v2_bp)
    app.register_blueprint(testbreed_v2_bp)
    app.register_blueprint(tokens_bp)
    app.register_blueprint(sale_request_bp)
    app.register_blueprint(tyck_till_bp)
    app.register_blueprint(uploads_bp)
